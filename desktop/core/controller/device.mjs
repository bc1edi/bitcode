import { fail } from '../primitives.mjs';
import { DEVICE_CREATE_MODES, DEVICE_METHODS } from './constants.mjs';

const onlyKeys = (params, allowed) => {
  if (Object.keys(params).some(key => !allowed.includes(key))) throw fail('INVALID_PARAMS', 'Unknown parameter');
};

/** Create the area serving linked phones: a narrow command allowlist over the other areas. */
export function createDeviceArea(ctx) {
  const { projects, sessions, runs, project, saveMeta, emit } = ctx;

  const visibleChat = sessionId => {
    const s = sessions.get(sessionId);
    return s && !s.archived && projects.has(s.projectId) ? s : null;
  };

  const commands = {
    'session.create': async params => {
      onlyKeys(params, ['projectId', 'mode']);
      const { projectId, mode } = params;
      if (mode === 'unattended') throw fail('MODE_NOT_ALLOWED', 'Mode not allowed');
      if (!DEVICE_CREATE_MODES.includes(mode)) throw fail('INVALID_PARAMS', 'Unknown mode');
      project(projectId);
      const meta = await ctx.createSession({ projectId, mode });
      // The phone cannot name a chat: its first message does.
      sessions.get(meta.sessionId).namePending = true;
      saveMeta();
      emit('session', { sessionId: meta.sessionId, type: 'created', data: meta });
      return meta;
    },
    'chat.submit': async params => {
      onlyKeys(params, ['sessionId', 'text']);
      const { sessionId, text } = params;
      if (typeof text !== 'string' || !text.trim()) throw fail('INVALID_PARAMS', 'Empty message');
      if (text.trim().startsWith('/')) throw fail('COMMAND_NOT_ALLOWED', 'Commands are not available from a phone');
      const s = visibleChat(sessionId);
      if (!s) throw fail('NOT_FOUND', 'Unknown session');
      ctx.loadMessages(s);
      return { command: false, run: await ctx.startRun({ sessionId, prompt: text, fromDevice: true }) };
    },
    'run.cancel': params => {
      onlyKeys(params, ['runId']);
      const r = runs.get(params.runId);
      if (!r || !visibleChat(r.sessionId)) throw fail('NOT_FOUND', 'Unknown run');
      return ctx.cancelRun(r.runId);
    },
  };

  const invoke = async (method, params) => {
    if (!DEVICE_METHODS.has(method)) throw fail('FORBIDDEN_ORIGIN');
    return commands[method](params);
  };

  return { invoke, visibleChat };
}
