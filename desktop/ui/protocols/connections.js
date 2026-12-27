// Where each protocol connects. Fields typed but not saved stay in a draft across redraws.
import { badge } from '../kit/feedback.js';

const NETWORKS = { bitcoin: ['signet', 'testnet4', 'testnet', 'mainnet'], liquid: ['testnet', 'mainnet'], cashu: ['testnet', 'regtest', 'mainnet'] };
const FIELDS = {
  bitcoin: { network: NETWORKS.bitcoin, esploraUrl: 'http://127.0.0.1:3002/api' },
  lightning: { lndRestUrl: 'https://127.0.0.1:8080', lndMacaroonPath: '~/.lnd/data/chain/bitcoin/signet/readonly.macaroon', tlsCertPath: '~/.lnd/tls.cert' },
  cashu: { network: NETWORKS.cashu, mintUrl: 'https://testnut.cashu.space' },
  liquid: { network: NETWORKS.liquid, esploraUrl: 'https://blockstream.info/liquidtestnet/api' },
  taproot: { tapdRestUrl: 'https://127.0.0.1:8089', tapdMacaroonPath: '~/.tapd/data/signet/readonly.macaroon' }
};
const ADDRESS_FIELD = { bitcoin: 'esploraUrl', lightning: 'lndRestUrl', cashu: 'mintUrl', liquid: 'esploraUrl', taproot: 'tapdRestUrl' };
const HELP = { bitcoin: 'fin_btcHelp', lightning: 'fin_lnHelp', cashu: 'fin_cashuHelp', liquid: 'fin_liquidHelp', taproot: 'fin_tapHelp' };
const NAMES = { bitcoin: 'Bitcoin', lightning: 'Lightning', cashu: 'Cashu', liquid: 'Liquid', taproot: 'Taproot Assets' };
export const CONNECTED_PROTOCOLS = Object.keys(FIELDS);
export const connectionId = protocol => `w-conn-${protocol}`;

export function connectionBadge(h, t, env, key) {
  if (!env) return badge(h, { label: t('wa_checking'), key });
  if (env.status === 'connected') return badge(h, { label: t('wa_connected'), tone: 'success', dot: true, key, title: env.network || '' });
  return env.status === 'error' ? badge(h, { label: t('wa_connError'), tone: 'danger', dot: true, key, title: env.error || '' }) : badge(h, { label: t('wa_notConnected'), dot: true, key });
}

export function createConnections({ kit, parts }) {
  const { V, h, api, toast, guard, t, load } = kit, { field, button, glyph } = parts;

  function row(protocol) {
    const fields = FIELDS[protocol], saved = V.conns?.[protocol]?.fields || {}, draft = (V.connDrafts[protocol] ||= {}), env = V.data[protocol]?.env || (V.data[protocol]?.error ? { status: 'error', error: V.data[protocol].error } : null);
    const valueOf = name => draft[name] ?? (saved[name] || (Array.isArray(fields[name]) ? fields[name][0] : ''));
    const save = guard(async event => {
      event.preventDefault();
      const result = await api('finance.configure', { protocol, fields: Object.fromEntries(Object.keys(fields).map(name => [name, valueOf(name)])) });
      V.connDrafts[protocol] = {};
      toast(`${t('fin_saved')} · ${result.status}`);
      await load(protocol);
    });
    const control = name => attributes => (Array.isArray(fields[name])
      ? h('select', { ...attributes, onChange: event => { draft[name] = event.target.value; } }, fields[name].map(option => h('option', { value: option, selected: valueOf(name) === option }, option)))
      : h('input', { ...attributes, type: 'text', class: 'mono', spellcheck: 'false', value: valueOf(name), placeholder: fields[name], onInput: event => { draft[name] = event.target.value.trim(); } }));
    return h('details', { class: 'wconn', id: connectionId(protocol) },
      h('summary', {}, h('span', { class: 'wtxt' }, h('b', {}, NAMES[protocol]), h('p', { class: 'mono' }, saved[ADDRESS_FIELD[protocol]] || t('nd_noServer'))), connectionBadge(h, t, env, `conn:${protocol}`), glyph('chevronRight')),
      h('form', { onSubmit: save }, h('p', { class: 'wnote wwide' }, t(HELP[protocol])), Object.keys(fields).map(name => field({ id: `${connectionId(protocol)}-${name}`, label: t(`nd_f_${name}`), control: control(name) })),
        env?.status === 'error' && env.error ? h('p', { class: 'werr wwide' }, env.error) : null,
        h('div', { class: 'wbtns wwide' }, button(t('nd_save'), { type: 'submit' }), h('span', { class: 'wnote' }, t('fin_sharedConfig')))));
  }
  return () => h('div', { class: 'wbox wlist' }, CONNECTED_PROTOCOLS.map(row));
}
