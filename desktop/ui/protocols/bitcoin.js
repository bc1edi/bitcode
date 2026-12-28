// The wallet used before Mutinynet: balance, history and the payments still to reconcile. It never receives or sends.
import { badge, emptyState } from '../kit/feedback.js';
import { graphBtc } from '../kit/graph-btc.js';
import { confirmedBalanceHistory } from './history.js';

const HISTORY_HEIGHT = 150;

export function createBitcoin({ V, h, api, toast, guard, t, sats, btc, short, copy, envChip, load, evidence, statusCard, refreshButton }) {
  const chartKeys = new Map();
  const chartKey = id => {
    if (!chartKeys.has(id)) chartKeys.set(id, {});
    return chartKeys.get(id);
  };
  function page(d) {
    if (!d.env) return [statusCard(d, 'bitcoin')];
    const env = d.env;
    const top = h('div', { class: 'fgrid' },
      h('div', { class: 'card balance' },
        h('div', { class: 'brow' }, h('span', { class: 'blabel' }, `${t('fin_balance')} · ${d.network}`), envChip(env)),
        d.wallet?.exists ? [h('div', { class: 'bbig num' }, btc(d.balance?.confirmedSats), h('span', { class: 'unit' }, d.network === 'mainnet' ? 'BTC' : 'tBTC')),
          h('div', { class: 'bsub num' }, `${sats(d.balance?.confirmedSats)} sat`, d.balance?.pendingSats ? h('span', { class: d.balance.pendingSats > 0 ? 'up' : 'down' }, ` · ${d.balance.pendingSats > 0 ? '+' : ''}${sats(d.balance.pendingSats)} ${t('fin_inMempool')}`) : null),
          balanceHistoryChart(d)]
          : h('div', { class: 'bempty' }, t('fin_noWallet')),
        h('div', { class: 'row', style: 'margin-top:16px' }, refreshButton('bitcoin')),
        evidence(env)),
      h('div', { class: 'card' }, h('h3', {}, t('fin_fees')),
        d.fees ? h('div', { class: 'feegrid num' }, [['fastestFee', 'fin_fast'], ['halfHourFee', 'fin_30m'], ['hourFee', 'fin_1h'], ['economyFee', 'fin_eco']].map(([k, l]) => h('div', {}, h('div', { class: 'fv' }, d.fees[k]), h('div', { class: 'fl' }, t(l))))) : h('p', {}, t('unavailable')),
        h('div', { class: 'status num', style: 'margin-top:10px' }, `${t('fin_height')} ${env?.tip ?? '—'} · sat/vB`)));
    const proposals = d.proposals?.length ? h('div', { class: 'card flush' }, h('h3', { class: 'pad' }, t('fin_proposals')), h('table', { class: 'list' },
      h('tr', {}, h('th', {}, 'id'), h('th', {}, t('fin_to')), h('th', {}, t('fin_amount')), h('th', {}, t('fin_fee')), h('th', {}, t('state')), h('th', {})),
      d.proposals.map(p => h('tr', {}, h('td', { class: 'num' }, p.id.slice(0, 10)), h('td', { class: 'num', title: p.to }, short(p.to)), h('td', { class: 'num' }, sats(p.amountSats)), h('td', { class: 'num' }, sats(p.feeSats)),
        h('td', {}, h('span', { class: `chip ${p.status === 'confirmed' ? 'ok' : ['unknown', 'rejected'].includes(p.status) ? 'err' : 'warn'}` }, t(`fin_st_${p.status}`))),
        h('td', {}, ['submitted', 'unknown', 'executing'].includes(p.status) && p.txid ? h('button', { class: 'btn sm', onClick: guard(async () => { const r = await api('finance.bitcoin.reconcile', { proposalId: p.id }); toast(`${t('fin_reconciled')} · ${t(`fin_st_${r.status}`)}`); await load('bitcoin'); }) }, t('fin_reconcile')) : null))))) : null;
    const txs = d.wallet?.exists ? h('div', { class: 'card flush' }, h('h3', { class: 'pad' }, t('fin_txs')),
      d.transactions?.length ? h('table', { class: 'list' }, h('tr', {}, h('th', {}, 'txid'), h('th', {}, t('fin_amount')), h('th', {}, t('state')), h('th', {}, t('fin_height')), h('th', {}, t('fin_date'))),
        d.transactions.slice(0, 50).map(x => h('tr', {}, h('td', { class: 'num', title: x.txid, style: 'cursor:copy', onClick: () => copy(x.txid) }, short(x.txid)),
          h('td', { class: `num ${x.deltaSats >= 0 ? 'up' : 'down'}` }, `${x.deltaSats >= 0 ? '+' : ''}${sats(x.deltaSats)} sat`),
          h('td', {}, badge(h, { key: `btc-tx:${x.txid}`, tone: x.confirmed ? 'confirmed' : 'mempool', dot: true, label: x.confirmed ? t('fin_confirmed') : t('fin_inMempool') })),
          h('td', { class: 'num' }, x.height ?? '—'), h('td', { class: 'num' }, x.time ? new Date(x.time).toLocaleString() : '—'))))
        : emptyState(h, { key: `btc-txs:${d.network}`, title: t('fin_noTxs'), description: t('fin_noTxsP') })) : null;
    return [top, proposals, txs];
  }
  function balanceHistoryChart(d) {
    const history = confirmedBalanceHistory(d.transactions, d.balance?.confirmedSats);
    if (!history) return null;
    const locale = () => (document.documentElement.lang === 'en' ? 'en-GB' : 'it-IT');
    const shortDate = time => (time ? new Date(time).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }) : '-');
    const longDate = time => (time ? new Date(time).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '-');
    const hasTimes = history.every((point, index) => Number.isFinite(point.time) && point.time > 0 && (index === 0 || point.time >= history[index - 1].time));
    return h('div', { class: 'bhistory' }, h('div', { class: 'blabel' }, t('fin_history')),
      graphBtc(h, {
        label: t('fin_history'), hint: t('fin_historyHint'), height: HISTORY_HEIGHT, axis: false, step: true, timeScale: hasTimes,
        playKey: chartKey(d.network || 'bitcoin'),
        points: history.map(point => ({ time: point.time, sats: BigInt(point.sats), height: point.height })),
        series: [{ key: 'sats', name: t('fin_balance'), format: value => `${sats(value)} sat`, tone: 'accent' }],
        notes: [{ key: 'height', name: t('fin_height'), format: value => String(value) }],
        shortDate, longDate
      }));
  }
  return page;
}
