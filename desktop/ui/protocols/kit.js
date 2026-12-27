// What every protocol page shares: the state kept between renders, the reads and the small building blocks.
// Every state shown comes from the backend; the finance service enforces test-only, human-confirmed spends.
import { confirmDialog } from '../kit/overlays.js';

export const PROTOCOLS = [['bitcoin', 'Bitcoin'], ['rgb', 'RGB'], ['lightning', 'Lightning'], ['cashu', 'Cashu'], ['liquid', 'Liquid'], ['taproot', 'Taproot Assets']];
export const RGB_WAIT = new Set(['locked', 'uninitialized', 'busy', 'stopped']);

export function createProtocolKit({ h, api, toast, guard, t, icon, rerender, openLimits, openFixTerminal }) {
  const V = { protocol: null, data: {}, conns: null, loading: {}, proposal: null, cashuToken: null, showEvidence: false, connDrafts: {},
    payForm: { invoice: '', maxFeeSats: '' }, cashuForm: { action: 'send', amountSats: '', locktimeSeconds: '', invoice: '', maxFeeSats: '' } };
  const confirmAction = options => confirmDialog(h, { cancelLabel: t('cancel'), ...options });
  const sats = n => (n == null ? '—' : Number(n).toLocaleString(document.documentElement.lang === 'en' ? 'en-US' : 'it-IT'));
  const btc = n => (n == null ? '—' : (Number(n) / 1e8).toFixed(8));
  const short = s => s ? `${s.slice(0, 10)}…${s.slice(-6)}` : '';
  const copy = (text, label) => { navigator.clipboard?.writeText(text); toast(`${label || t('copied')}`); };
  const envChip = env => !env ? null : env.status === 'not_configured' ? h('span', { class: 'chip' }, t('fin_notConfigured'))
    : env.status === 'error' ? h('span', { class: 'chip err' }, t('fin_error'))
    : RGB_WAIT.has(env.status) ? h('span', { class: 'chip warn' }, t(`fin_rgbState_${env.status}`))
    : env.environment === 'test' ? h('span', { class: 'chip ok' }, `${t('fin_test')} · ${env.network}`)
    : env.environment === 'production' ? h('span', { class: 'chip info' }, `${t('fin_production')} · ${env.network}`)
    : h('span', { class: 'chip warn' }, `${t('fin_unverified')} · ${env.network || '?'}`);

  async function readConnections() { try { V.conns = await api('finance.connections'); } catch {} }
  async function load(protocol, { quiet = false } = {}) {
    V.loading[protocol] = true; if (!quiet) rerender();
    try { V.data[protocol] = await api(protocol === 'rgb' ? 'rgb.overview' : 'finance.overview', protocol === 'rgb' ? {} : { protocol }); V.data[protocol].error = null; }
    catch (e) { V.data[protocol] = { ...(V.data[protocol] || {}), error: e.message }; }
    finally { V.loading[protocol] = false; }
    await readConnections();
    rerender();
  }
  // Lightning first: Cashu and Taproot Assets are verified through it.
  const loadAll = guard(async protocols => {
    const [first, rest] = [protocols.filter(p => p === 'lightning'), protocols.filter(p => p !== 'lightning')];
    for (const protocol of first) await load(protocol, { quiet: true });
    await Promise.all(rest.map(protocol => load(protocol, { quiet: true })));
  });

  function evidence(env) {
    if (!env?.evidence?.length) return null;
    return h('div', { class: 'evidence' }, h('button', { class: 'linkbtn', onClick: () => { V.showEvidence = !V.showEvidence; rerender(); } }, `${V.showEvidence ? '▾' : '▸'} ${t('fin_proof')}`),
      V.showEvidence ? h('dl', { class: 'kv' }, env.evidence.map(e => [h('dt', {}, e.source), h('dd', { class: 'mono' }, e.value)]), h('dt', {}, t('fin_checked')), h('dd', { class: 'mono' }, new Date(env.at).toLocaleTimeString())) : null);
  }
  // The limits belong to the Wallet page, so a missing one leads there.
  function cannotSend(d, titleKey) {
    const blockers = d.spendBlockers || [];
    return h('div', { class: 'card warnc' }, h('h3', {}, t(titleKey)), h('p', {}, t('fin_cannotSend')),
      h('ul', { class: 'blockers' }, blockers.map(b => h('li', {}, t(`fin_block_${b}`)))),
      blockers.includes('no_policy') ? h('button', { class: 'btn', type: 'button', onClick: openLimits }, t('wa_setLimits')) : null);
  }
  function statusCard(d, protocol) {
    if (!d) return h('div', { class: 'card' }, h('p', {}, '…'));
    if (d.env?.status === 'error' || d.error) return h('div', { class: 'card warnc' }, h('h3', {}, t('fin_error')), h('p', { class: 'mono' }, d.env?.error || d.error));
    return h('div', { class: 'card' }, h('h3', {}, t('fin_notConfigured')), h('p', {}, t(`fin_${protocol}Intro`)));
  }
  const refreshButton = protocol => h('button', { class: 'btn ghost', type: 'button', onClick: () => load(protocol) }, V.loading[protocol] ? '…' : `↻ ${t('refresh')}`);
  const loadingCard = () => h('div', { class: 'card' }, h('span', { class: 'typing' }, h('i'), h('i'), h('i')), ' ', t('fin_loading'));
  // A node that is locked, has no wallet or is stopped gets the one action that moves it forward, in a visible terminal.
  const fixButton = (action, nodeUrl, { primary = false, onClose = () => load('rgb', { quiet: true }) } = {}) =>
    h('button', { class: `btn ${primary ? 'primary' : 'sm'}`, type: 'button', onClick: () => openFixTerminal(action, nodeUrl, onClose) }, t(`fin_rgbFix_${action}`));
  function forget() { V.proposal = null; V.cashuToken = null; V.showEvidence = false; }

  return { V, h, api, toast, guard, t, icon, rerender, confirmAction, sats, btc, short, copy, envChip, load, loadAll, readConnections, evidence, cannotSend, statusCard, refreshButton, loadingCard, fixButton, forget };
}
