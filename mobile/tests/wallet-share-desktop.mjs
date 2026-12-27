// The phone wallet of this app joined to the real wallet code of Desktop, in one process. Both clocks move by hand.
import { openDesktop } from '../../desktop/tests/phone-wallet-desktop.mjs';
import { createWalletController } from '../src/wallet/controller.ts';
import { createWalletShare } from '../src/wallet/share/share.ts';
import { error, flush, harness } from './core-fake-link.mjs';
import { assets, createFakeEngine } from './wallet-fake-engine.mjs';

// The contract wants the full id of a token, and the one of the shared fixture is short.
assets.usdt.id = 'rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo';
export const usdt = assets.usdt.id;
export const ADDRESS = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';
export const OTHER_ADDRESS = 'tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3q0sl5k7';
const PHONE_START = 1_000_000;

export async function openShare(t, { sats = '500000', usdt: tokens = '0', phase = 'ready', ...options } = {}) {
  const desktop = await openDesktop(t, options);
  const lan = desktop.linkPhone('Pixel');
  const world = {
    desktop, lan, h: null, controller: null, share: null,
    /** Return true to lose the answer of a request that the computer has received. */
    losesAnswer: () => false,
    /** Return true for a request that never arrives. */
    losesRequest: () => false,
    calls: [],
    now: () => desktop.clock.at,
    wallet: null,
  };
  world.wallet = createFakeEngine({ phase, sats, usdt: tokens, now: world.now });

  /** The app starts, after a crash or for the first time: only what it wrote is left. */
  world.boot = async ({ connect = true } = {}) => {
    const sealed = world.h ? Object.fromEntries([...world.h.files].map(([name, text]) => [name, JSON.parse(text)])) : {};
    const isLinked = world.h ? await world.h.linkedNatively() : true;
    world.h?.engine.stop();
    const h = harness({ sealed, linked: isLinked, wallet: true, startStatus: { phase: 'connecting' } });
    h.phone.clockShift = desktop.clock.at - PHONE_START;
    h.computer.answer = async (method, path, body) => {
      if (!path.startsWith('/wallet/')) return undefined;
      world.calls.push({ method, path, body });
      if (world.losesRequest(method, path, body)) return error('UNREACHABLE', 0);
      const answer = await lan.call(method, path, body ?? undefined);
      if (world.losesAnswer(method, path, body)) return error('UNREACHABLE', 0);
      if (answer.status < 300) return { ok: true, status: answer.status, body: JSON.stringify(answer.body) };
      return error(answer.code, answer.status, answer.body.error.retryAfterMs ?? null);
    };
    world.h = h;
    world.controller = createWalletController(world.wallet.engine, { now: world.now });
    world.share = createWalletShare(h.engine.walletLink, world.wallet.engine, world.controller);
    await h.start();
    await world.controller.open();
    await world.share.start();
    if (connect) await world.connect();
    await world.settle();
  };

  let seen = 0;
  const deliver = () => {
    for (const { event, data } of lan.events().slice(seen)) {
      seen += 1;
      // The other events belong to the chats, which have their own tests.
      if (event === 'hello' || event === 'wallet.proposal') world.h.event(event, data);
    }
  };
  /** Requests go through a real socket, so what they cause arrives a little later. */
  world.settle = async () => {
    for (let turn = 0; turn < 12; turn += 1) {
      await flush();
      await new Promise((resolve) => setTimeout(resolve, 2));
      deliver();
    }
  };
  world.connect = async () => {
    world.h.status({ phase: 'connected', reason: null });
    seen = 0;
    lan.listen();
    await world.settle();
  };
  world.disconnect = async () => {
    world.h.status({ phase: 'offline', reason: 'unreachable', features: [] });
    await world.settle();
  };
  world.advance = async (ms) => {
    desktop.clock.at += ms;
    await world.h.advance(ms);
    await world.settle();
  };
  world.state = () => world.share.getState();
  world.sent = (method, path) => world.calls.filter((call) => call.method === method && call.path.startsWith(path));
  world.shareEverything = async () => {
    const { actions } = world.share;
    for (const turnOn of [actions.setSharing, actions.setProposals]) {
      const result = await turnOn(true);
      if (!result.ok) throw new Error(result.failure.code);
    }
    await world.settle();
    await world.advance(10_000);
  };
  world.propose = async ({ assetId = 'btc', amount = '25000', destination = ADDRESS, reason = 'Test invoice 12', chatId = 'chat-9' } = {}) => {
    const { proposalId } = desktop.c.phoneWallet.agentCall('phone_payment_propose', { asset_id: assetId, amount, destination, reason }, { chatId, chatName: 'Pay the test invoice' });
    await world.settle();
    return proposalId;
  };
  /** What the page on the computer says about a proposal. */
  world.onDesktop = async (proposalId) => {
    const { proposals } = await desktop.ui('wallet.phoneProposals');
    const { state, code } = proposals.find((proposal) => proposal.proposalId === proposalId);
    return code ? `${state} ${code}` : state;
  };
  await world.boot();
  return world;
}
