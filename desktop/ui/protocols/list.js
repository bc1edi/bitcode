// "Other protocols" in the Wallet: a short list, then one page per protocol with everything it can do.
import { PROTOCOLS } from './kit.js';
import { connectionBadge } from './connections.js';
import { createCashu } from './cashu.js';
import { createLightning } from './lightning.js';
import { createLiquid } from './liquid.js';
import { createTaproot } from './taproot.js';

const OTHER_PROTOCOLS = ['lightning', 'cashu', 'liquid', 'taproot'];
const ACTIONS = { lightning: 'fin_payInvoice', cashu: 'wa_openProtocol', liquid: 'wa_openProtocol', taproot: 'wa_openProtocol' };

export function createProtocolList({ kit, parts, goHome, openList, openProtocol, openConnection }) {
  const { V, h, t, statusCard, loadingCard, refreshButton } = kit, { page, flowHeader, button } = parts;
  const names = Object.fromEntries(PROTOCOLS);
  const pages = { lightning: createLightning(kit), cashu: createCashu(kit), liquid: createLiquid(kit), taproot: createTaproot(kit) };
  const envOf = protocol => V.data[protocol]?.env || (V.data[protocol]?.error ? { status: 'error', error: V.data[protocol].error } : null);

  function card(protocol) {
    const env = envOf(protocol), isConnected = env?.status === 'connected';
    return h('section', { class: 'wbox wpad', 'aria-labelledby': `w-p-${protocol}` }, h('div', { class: 'wph' }, h('h2', { id: `w-p-${protocol}` }, names[protocol]), connectionBadge(h, t, env, `protocol:${protocol}`)),
      h('p', {}, t(`wa_about_${protocol}`)), h('div', { class: 'wbtns' }, isConnected ? button(t(ACTIONS[protocol]), { id: `w-open-${protocol}`, 'aria-describedby': `w-p-${protocol}`, onClick: () => openProtocol(protocol) }) : null,
        button(t(isConnected ? 'wa_connection' : 'wa_connectInNode'), { variant: isConnected ? 'ghost' : '', 'aria-describedby': `w-p-${protocol}`, onClick: () => openConnection(protocol) })));
  }
  const list = () => page('wallet:protocols', 'wflow', flowHeader(t('wa_protocols'), goHome), h('p', { class: 'lead' }, t('wa_protocolsLead')), h('div', { class: 'wprot' }, OTHER_PROTOCOLS.map(card)));
  function detail(protocol) {
    const data = V.data[protocol];
    return page(`wallet:${protocol}`, 'wflow fin', flowHeader(names[protocol], openList), h('div', { class: 'wbtns wtop' }, button(t('wa_connection'), { onClick: () => openConnection(protocol) }), refreshButton(protocol)),
      h('div', { class: 'fbody' }, !data ? loadingCard() : data.env?.status === 'connected' ? pages[protocol](data) : statusCard(data, protocol)));
  }
  return { list, detail };
}
