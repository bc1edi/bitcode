// `bitcode finance wallet` for people. Scripts get the same data as JSON.
import { box } from './cli-brand.mjs';
import { formatUnits } from './rgb/format.mjs';
import { tokenCheck, tokenTicker, tokenUnit, tokenWarning } from './rgb/token-text.mjs';
import { cleanLabel, isRecognised } from './rgb/tokens.mjs';
import * as t from './theme.mjs';

const SHOWN_MOVEMENTS = 10, MAX_ERROR = 160;
const TEXTS = {
  en: {
    title: 'RGB node wallet', movements: 'Activity', none: 'No activity.', more: n => `${n} more with --json`, incoming: 'Incoming', reserved: 'Reserved', reservedBtc: 'Reserved for tokens',
    testUsdt: 'Test USDT from KaleidoSwap', fee: 'fee', partial: 'Some data is missing', in: 'Received', out: 'Sent', close: 'The node does not list it. It can be closed on the Wallet page of bitcode Desktop.',
    states: { waiting: 'waiting', confirming: 'waiting for confirmation', done: 'done', failed: 'failed', uncertain: 'to be checked' },
  },
  it: {
    title: 'Wallet del nodo RGB', movements: 'Movimenti', none: 'Nessun movimento.', more: n => `altri ${n} con --json`, incoming: 'In arrivo', reserved: 'Riservati', reservedBtc: 'Riservati ai token',
    testUsdt: 'USDT di prova da KaleidoSwap', fee: 'commissione', partial: 'Alcuni dati mancano', in: 'Ricevuti', out: 'Inviati', close: 'Il nodo non lo elenca. Si può chiudere dalla pagina Wallet di bitcode Desktop.',
    states: { waiting: 'in attesa', confirming: 'in attesa di conferma', done: 'completato', failed: 'non riuscito', uncertain: 'da verificare' },
  },
};
const isPositive = units => BigInt(units) > 0n;

export function walletBoxes({ network, assets, movements, errors }, caps, lang = 'en') {
  const texts = TEXTS[lang] || TEXTS.en;
  const amount = (units, { assetId, precision }) => `${formatUnits(units, precision)} ${assetId === 'btc' ? 'BTC' : tokenUnit(assetId, lang)}`;
  const nameOf = asset => (isRecognised(asset.assetId) ? texts.testUsdt : `${tokenTicker(asset, lang)} (${tokenCheck(asset, lang)})`);

  function assetRows(asset) {
    const isBitcoin = asset.assetId === 'btc', warning = tokenWarning(asset, lang);
    return [
      `${t.bold(amount(asset.spendable, asset))}${isBitcoin ? '' : `  ${nameOf(asset)}`}`,
      ...(isBitcoin ? [] : [t.faint(asset.assetId)]), ...(warning ? [t.danger(warning)] : []),
      ...(isPositive(asset.incoming) ? [t.faint(`${texts.incoming}: ${amount(asset.incoming, asset)}`)] : []),
      ...(isPositive(asset.reserved) ? [t.faint(`${isBitcoin ? texts.reservedBtc : texts.reserved}: ${amount(asset.reserved, asset)}`)] : []),
    ];
  }
  function movementRows(movement) {
    const isOther = movement.assetId !== 'btc' && !isRecognised(movement.assetId);
    const date = new Date(movement.at).toISOString().slice(0, 16).replace('T', ' ');
    return [
      [t.faint(`${date}Z`), texts[movement.direction], amount(movement.amount, movement), t.faint(texts.states[movement.state]), ...(movement.feeSats ? [t.faint(`${texts.fee} ${movement.feeSats} sat`)] : [])].join('  '),
      ...(isOther ? [t.faint(`  ${tokenTicker(movement, lang)} ${movement.assetId}`)] : []),
      ...(movement.state === 'uncertain' && movement.proposalId ? [t.faint(`  id ${movement.proposalId}`)] : []),
      ...(movement.canClose ? [t.faint(`  ${texts.close}`)] : []),
    ];
  }
  // A payment still to be checked is never left out.
  const shown = movements.filter((movement, index) => index < SHOWN_MOVEMENTS || movement.state === 'uncertain'), hidden = movements.length - shown.length;
  return [
    box(`${t.bold(texts.title)}  ${t.faint(network)}`, assets.flatMap(assetRows), caps),
    box(texts.movements, movements.length ? [...shown.flatMap(movementRows), ...(hidden ? [t.faint(texts.more(hidden))] : [])] : [t.faint(texts.none)], caps),
    ...(errors.length ? [box(texts.partial, errors.map(error => cleanLabel(error, MAX_ERROR)), caps)] : []),
  ].join('\n');
}
