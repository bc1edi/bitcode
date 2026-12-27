// Routes of the phone protocol that need a session (docs/mobile-protocol.md).
// The HTTP layer has already checked the token and limits; this module checks
// the fields, runs each command once per requestId and reads through the
// controller's single read method.
import { DEVICE_MODEL_ID, SATS } from './controller/constants.mjs';
import { canonical, fail, hash } from './primitives.mjs';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PROJECT_ID = /^p_[0-9a-f]{16}$/;
const MAX_MESSAGE_LENGTH = 32_768;

// Refusals that save nothing: the same requestId can be tried again.
const EXPECTED_ERRORS = new Set([
  'CHAT_BUSY', 'CHAT_NOT_FOUND', 'CHAT_READ_ONLY', 'COMMAND_NOT_ALLOWED', 'MODE_NOT_ALLOWED',
  'MODEL_NOT_ALLOWED', 'PROJECT_NOT_FOUND', 'RUN_UNAVAILABLE', 'SAT_NOT_ALLOWED', 'TOKEN_INVALID', 'UNAVAILABLE',
]);

const invalid = () => fail('INVALID_REQUEST', 'Invalid request');

const checkFields = (body, names) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid();
  const keys = Object.keys(body);
  if (keys.length !== names.length || !names.every(name => keys.includes(name))) throw invalid();
};

const checkChoice = ({ sat, model }) => {
  if (sat !== null && !SATS.includes(sat)) throw invalid();
  if (model !== null && !(typeof model === 'string' && DEVICE_MODEL_ID.test(model))) throw invalid();
};

const PROTOCOL_ERRORS = new Set([
  ...EXPECTED_ERRORS, 'COPY_NOT_FOUND', 'COPY_WALLET_LIMIT', 'INTERNAL', 'INVALID_REQUEST', 'OUTCOME_UNKNOWN',
  'PROPOSAL_CLOSED', 'PROPOSAL_EXPIRED', 'PROPOSAL_NOT_FOUND', 'REQUEST_ID_REUSED', 'ROUTE_NOT_FOUND', 'RUN_NOT_FOUND',
]);

export function createDeviceApi({ controller, requests, hub }) {
  const inFlight = new Map();

  const found = (value, code) => {
    if (!value) throw fail(code, 'Not found');
    return value;
  };
  const chat = chatId => found(controller.deviceRead({ chatId }), 'CHAT_NOT_FOUND');
  const ok = (body, status = 200) => ({ status, body });

  // The cursor is taken in the same synchronous step as the read, after the held events are flushed.
  const snapshot = read => {
    const cursor = hub.cursor();
    return { cursor, ...read() };
  };

  const command = (isActive, method, params) => {
    if (!isActive()) throw fail('TOKEN_INVALID', 'Session no longer valid');
    // Preparing a run can take a while: the controller asks again just before registering it.
    return controller.invoke(method, params, 'device', { isActive });
  };

  const createChat = async (body, isActive) => {
    try {
      const meta = await command(isActive, 'session.create', { projectId: body.projectId, mode: body.mode, satId: body.sat || '', model: body.model });
      return { chatId: meta.sessionId };
    } catch (e) {
      if (e.code === 'NOT_FOUND') throw fail('PROJECT_NOT_FOUND', 'Unknown project');
      throw e;
    }
  };

  const setOptions = async (chatId, { sat, model }, isActive) => {
    try {
      await command(isActive, 'session.update', { sessionId: chatId, satId: sat || '', model });
    } catch (e) {
      if (e.code === 'NOT_FOUND') throw fail('CHAT_NOT_FOUND', 'Unknown chat');
      if (e.code === 'BUSY') throw fail('CHAT_BUSY', 'A run is active in this chat');
      throw e;
    }
  };

  const sendMessage = async (chatId, body, isActive) => {
    try {
      const { run } = await command(isActive, 'chat.submit', { sessionId: chatId, text: body.text });
      return { chatId, runId: run.runId };
    } catch (e) {
      if (['TOKEN_INVALID', 'CHAT_READ_ONLY', 'COMMAND_NOT_ALLOWED'].includes(e.code)) throw e;
      if (e.phase === 'save') throw fail('INTERNAL', 'The message could not be saved');
      if (e.code === 'NOT_FOUND') throw fail('CHAT_NOT_FOUND', 'Unknown chat');
      if (e.code === 'BUSY') throw fail('CHAT_BUSY', 'A run is active in this chat');
      // Anything else failed while preparing the run, before the message was saved.
      throw fail('RUN_UNAVAILABLE', 'The run cannot start');
    }
  };

  // Runs a command at most once per device and requestId; repeats get the first result.
  const once = async ({ deviceId, requestId, method, path, body, execute }) => {
    const key = `${deviceId}/${requestId}`, digest = hash(canonical([method, path, body]));
    const running = inFlight.get(key);
    if (running) {
      if (running.digest !== digest) throw fail('REQUEST_ID_REUSED', 'Request id used for another request');
      return { duplicate: true, result: await running.promise };
    }
    let duplicate = false;
    const promise = (async () => {
      const record = await requests.begin(deviceId, requestId, digest);
      if (record.state === 'reused') throw fail('REQUEST_ID_REUSED', 'Request id used for another request');
      if (record.state === 'unknown') throw fail('OUTCOME_UNKNOWN', 'The outcome of this request is unknown');
      if (record.state === 'done') { duplicate = true; return record.result; }
      let result;
      try {
        result = await execute();
      } catch (e) {
        if (EXPECTED_ERRORS.has(e.code)) await requests.abort(deviceId, requestId);
        throw e;
      }
      await requests.finish(deviceId, requestId, result);
      return result;
    })();
    inFlight.set(key, { digest, promise });
    try {
      const result = await promise;
      return { duplicate, result };
    } finally { inFlight.delete(key); }
  };

  const routes = {
    'GET /projects': () => ok(controller.deviceRead({ projects: true })),
    'GET /models': async ({ isActive }) => ok(await command(isActive, 'models.available', {})),
    'GET /chats': () => ok(snapshot(() => controller.deviceRead({ chats: true }))),
    'GET /chats/:chatId': ({ params }) => ok(snapshot(() => found(controller.deviceRead({ transcript: params.chatId }), 'CHAT_NOT_FOUND'))),
    'POST /chats': async ({ body, deviceId, path, isActive }) => {
      checkFields(body, ['requestId', 'projectId', 'mode', 'sat', 'model']);
      checkChoice(body);
      const { requestId, projectId, mode } = body;
      if (!UUID_V4.test(requestId) || typeof projectId !== 'string' || !PROJECT_ID.test(projectId)) throw invalid();
      if (mode === 'unattended') throw fail('MODE_NOT_ALLOWED', 'Mode not allowed');
      if (mode !== 'manual' && mode !== 'assisted') throw invalid();
      const { duplicate, result } = await once({ deviceId, requestId, method: 'POST', path, body, execute: () => createChat(body, isActive) });
      return ok({ duplicate, chat: chat(result.chatId) }, duplicate ? 200 : 201);
    },
    'POST /chats/:chatId/messages': async ({ params, body, deviceId, path, isActive }) => {
      checkFields(body, ['requestId', 'text']);
      const { requestId, text } = body;
      if (!UUID_V4.test(requestId) || typeof text !== 'string' || text.length > MAX_MESSAGE_LENGTH || !text.trim()) throw invalid();
      if (text.trim().startsWith('/')) throw fail('COMMAND_NOT_ALLOWED', 'Commands are not available from a phone');
      const { duplicate, result } = await once({ deviceId, requestId, method: 'POST', path, body, execute: () => sendMessage(params.chatId, body, isActive) });
      return ok({ duplicate, chatId: result.chatId, runId: result.runId }, duplicate ? 200 : 202);
    },
    'POST /chats/:chatId/options': async ({ params, body, isActive }) => {
      checkFields(body, ['sat', 'model']);
      checkChoice(body);
      await setOptions(params.chatId, body, isActive);
      return ok({ chat: chat(params.chatId) });
    },
    'POST /runs/:runId/cancel': async ({ params, body, isActive }) => {
      checkFields(body, []);
      const runId = params.runId;
      found(controller.deviceRead({ runId }), 'RUN_NOT_FOUND');
      try { await command(isActive, 'run.cancel', { runId }); }
      catch (e) { throw e.code === 'NOT_FOUND' ? fail('RUN_NOT_FOUND', 'Unknown run') : e; }
      const finished = !!controller.deviceRead({ runId })?.finished;
      return ok({ runId, state: finished ? 'finished' : 'stopping' }, finished ? 200 : 202);
    },
  };

  // The fake Desktop of the phone tests has no phone wallet, like Desktop 1.3.
  const wallet = controller.phoneWallet;
  if (wallet) Object.assign(routes, {
    'PUT /wallet/state': ({ body, deviceId }) => ok(wallet.putState(deviceId, body)),
    'PUT /wallet/backup': ({ body, deviceId }) => {
      const stored = wallet.putCopy(deviceId, body);
      return ok(stored, stored.duplicate ? 200 : 201);
    },
    'GET /wallet/backup': ({ query, deviceId }) => ok(query.copy ? wallet.readCopy(deviceId, query.copy) : wallet.listCopies(deviceId)),
    'GET /wallet/proposals': ({ deviceId }) => ok(wallet.listProposals(deviceId)),
    'POST /wallet/proposals/:proposalId/outcome': ({ params, body, deviceId }) => ok(wallet.reportOutcome(deviceId, params.proposalId, body)),
  });

  const call = async ({ route, params = {}, query = {}, body, deviceId, path, isActive }) => {
    const handler = Object.hasOwn(routes, route) ? routes[route] : null;
    if (!handler) throw fail('ROUTE_NOT_FOUND', 'Unknown route');
    if (route !== 'GET /wallet/backup' && Object.keys(query).length) throw invalid();
    try { return await handler({ params, query, body, deviceId, path, isActive }); }
    catch (e) { throw PROTOCOL_ERRORS.has(e.code) ? e : fail('INTERNAL', 'Internal error'); }
  };

  return { call, hub };
}
