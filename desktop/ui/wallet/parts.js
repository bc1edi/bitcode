// Building blocks shared by the Wallet and Node pages.
import { badge } from '../kit/feedback.js';
import { icon, mutinynetMark } from '../icons.js';
import { amountText, bitcoinText, dayOf, euroText, satsText, timeText } from './format.js';
import { sat } from '../marks.js';
import { describeMovement, imitationKey, isUnverified, kindOf, labelOf, tickerOf, UNITS, verifyKey } from './tokens.js';

export function createParts({ h, t, language, showsEuro }) {
  // One pass, so a name chosen by a stranger is never read as a slot or as a replacement pattern.
  const fill = (key, values) => t(key).replace(/\{(\w+)\}/g, (slot, name) => (Object.hasOwn(values, name) ? String(values[name]) : slot));
  // The same for values that are elements, such as a name written by a stranger in its own <bdi>.
  const fillNodes = (key, values) => t(key).split(/\{(\w+)\}/).map((part, index) => (index % 2 ? values[part] : part));
  const glyph = (name, size = 20) => icon(name, { size, cls: 'wico' });
  const mark = name => h('span', { class: 'wmark' }, glyph(name));
  const button = (label, { variant = '', glyph: name, busy = false, disabled = false, ...attributes } = {}) => h('button', { type: 'button', ...attributes, class: `btn ${variant}`.trim(), disabled: disabled || busy, 'aria-busy': busy ? 'true' : false },
    name ? glyph(name) : null, h('span', { class: 'wlabel' }, label));
  const squareButton = (label, name, attributes) => h('button', { type: 'button', class: 'wback', 'aria-label': label, title: label, ...attributes }, glyph(name));

  function when(at) {
    const day = dayOf(at, language()), time = timeText(at, language());
    return day === 'today' || day === 'yesterday' ? fill(`wa_at_${day}`, { time }) : fill('wa_at_date', { date: day, time });
  }
  const clock = at => timeText(at, language());
  const capital = text => text.charAt(0).toUpperCase() + text.slice(1);
  const sats = value => satsText(value, language());
  const bitcoin = value => bitcoinText(value, language());
  const unitOf = asset => UNITS[kindOf(asset)] || t('wa_tokenUnit');
  const withUnit = (units, asset) => `${amountText(units, asset, language())} ${unitOf(asset)}`;
  // Only for bitcoin: a token never gets a value in euros.
  function euroLine(satoshis, price) {
    if (!price || !showsEuro()) return null;
    const n = euroText(satoshis, price.eurCentsPerBitcoin, language());
    return h('span', { class: 'weuro' }, price.stale ? fill('wa_euroStale', { n, when: when(price.at) }) : fill('wa_euro', { n }));
  }

  const network = name => (name === 'mutinynet' ? h('span', { class: 'wnet' }, mutinynetMark(), 'Mutinynet')
    : name === 'signetcustom' ? h('span', { class: 'wnet' }, glyph('flask'), t('wa_networkUnproven')) : null);
  const testLine = () => h('p', { class: 'wtestline' }, glyph('flask'), h('span', {}, h('b', {}, t('wa_testBold')), ' ', t('wa_testLine')));
  const page = (place, className, ...children) => h('div', { class: `page w ${className}`.trim(), 'data-place': place }, children);
  const heading = text => h('h1', { tabindex: '-1' }, text);
  const flowHeader = (title, onBack, networkName) => h('header', { class: 'whead' }, squareButton(t('wa_back'), 'back', { id: 'w-back', onClick: onBack }), heading(title), h('span', { class: 'wgrow' }), network(networkName));
  const alert = ({ lead, title, body, actions = [], className = '' }) => h('div', { class: `walert ${className}`.trim() }, lead,
    h('div', {}, h('b', {}, title), body ? h('p', {}, body) : null, actions.length ? h('div', { class: 'wbtns' }, actions) : null));
  const section = (id, title, { lead, extra, className = '' }, ...children) => h('section', { class: `wsec ${className}`.trim(), 'aria-labelledby': id },
    h('div', { class: 'wsec-h' }, lead, h('h2', { id, tabindex: '-1' }, title), extra), children);
  const readOnly = (key, tone) => badge(h, { label: t(key), tone });

  // The ID in the label keeps two buttons apart.
  const verifyButton = (asset, id, onVerify) => h('button', { type: 'button', class: 'btn sm wverify', id, 'aria-label': `${t(verifyKey(asset))} ${asset.ticker} ${asset.assetId}`, onClick: () => onVerify(asset) },
    h('span', { class: 'wsat', 'aria-hidden': 'true' }, sat('hash', { size: 20 })), h('span', { class: 'wlabel' }, t(verifyKey(asset))));
  const imitationLine = asset => (imitationKey(asset) ? h('p', { class: 'wfake' }, glyph('warning', 16), h('span', {}, t(imitationKey(asset)))) : null);
  function tokenNotices(asset, onVerify) {
    if (!asset.contract) return [];
    const verify = verifyButton(asset, 'w-verify-token', onVerify);
    return [imitationKey(asset) ? alert({ lead: glyph('warning'), title: t(imitationKey(asset)), body: t('wa_lookalikeBody') }) : null,
      isUnverified(asset) ? alert({ lead: glyph('info'), title: t('wa_unverifiedTitle'), body: t('wa_unverifiedBody'), actions: [verify] }) : h('div', {}, verify)];
  }

  function assetCard(asset, price, { assets = [], onVerify } = {}) {
    const kind = kindOf(asset), isBitcoin = kind === 'btc', has = value => BigInt(value) > 0n;
    const name = isBitcoin ? h('p', {}, h('b', {}, t('wa_bitcoin')))
      : h('p', { title: asset.assetId }, h('b', {}, h('bdi', {}, kind === 'usdt' ? t('wa_testUsdt') : labelOf(asset, assets, t))), kind === 'usdt' ? `, ${t('wa_fromKaleido')}` : null);
    return h('div', { class: 'wasset' }, h('span', { class: `wcoin ${kind}`, 'aria-hidden': 'true' }, { btc: '₿', usdt: '₮' }[kind] || '?'),
      h('div', {}, name, imitationLine(asset), h('div', { class: 'wamount' }, amountText(asset.spendable, asset, language()), ' ', h('small', {}, unitOf(asset))),
        isBitcoin ? h('p', {}, fill('wa_sats', { n: sats(asset.spendable) })) : null, isBitcoin ? h('p', {}, euroLine(asset.spendable, price)) : null,
        has(asset.reserved) ? h('p', {}, isBitcoin ? fill('wa_reserved', { n: bitcoin(asset.reserved) }) : fill('wa_reservedToken', { n: withUnit(asset.reserved, asset) })) : null,
        has(asset.incoming) ? h('p', {}, fill('wa_incoming', { n: withUnit(asset.incoming, asset) })) : null,
        asset.contract && onVerify ? verifyButton(asset, `w-verify-${asset.assetId}`, onVerify) : null));
  }

  function closePanel({ proposalId }, { busy, onClose, onCancel }) {
    return h('div', { class: 'wclose', role: 'group', tabindex: '-1', id: `w-close-panel-${proposalId}`, 'aria-label': t('wa_closeSend') }, h('p', {}, t('wa_closeBody')),
      h('div', { class: 'wbtns' }, button(t('wa_closeConfirm'), { id: `w-close-confirm-${proposalId}`, busy, onClick: () => onClose(proposalId) }), button(t('cancel'), { variant: 'ghost', id: `w-close-cancel-${proposalId}`, disabled: busy, onClick: onCancel })));
  }
  // follow: what the user can do with a payment whose outcome is unknown; the phone list has none.
  function movementRow(movement, assets, follow) {
    const { kind, asset, titleKey, amount, sign, feeSats, stateKey, canCheck, canClose } = describeMovement(movement, assets);
    const time = when(movement.at), detail = [stateKey ? `${t(stateKey)}, ${time}` : capital(time), feeSats ? fill('wa_feeOf', { n: sats(feeSats) }) : null].filter(Boolean).join(' · ');
    const isClosing = follow?.closing?.proposalId === movement.proposalId && canClose;
    return h('li', {}, h('div', { class: 'wmove' }, h('span', { class: 'wtile' }, glyph(movement.direction === 'in' ? 'receive' : 'send')),
      h('div', { class: 'wtxt' }, h('b', {}, asset ? fill(titleKey, { n: labelOf(asset, assets, t) }) : t(titleKey)), imitationLine(asset), h('span', {}, stateKey ? glyph(['failed', 'uncertain'].includes(movement.state) ? 'warning' : 'clock', 16) : null, detail)),
      h('div', { class: 'wval' }, `${sign}${amountText(amount, movement, language())} ${UNITS[kind] || t('wa_tokenUnit')}`)),
      follow && (canCheck || canClose) && !isClosing ? h('div', { class: 'wbtns wfollow' }, canCheck ? button(t('wa_checkNow'), { variant: 'sm', id: `w-check-${movement.id}`, onClick: () => follow.onCheck(movement.proposalId) }) : null,
        canClose ? button(t('wa_closeSend'), { variant: 'sm', id: `w-close-${movement.proposalId}`, onClick: () => follow.onAskClose(movement.proposalId) }) : null) : null,
      isClosing ? closePanel(movement, { busy: follow.closing.busy, onClose: follow.onClose, onCancel: follow.onCancelClose }) : null);
  }
  const movementList = (movements, assets, follow) => h('ul', { class: 'wbox wlist' }, movements.map(movement => movementRow(movement, assets, follow)));

  function field({ id, label, hint, error, control, className = '' }) {
    const noteId = `${id}-note`;
    const element = control({ id, 'aria-describedby': hint || error ? noteId : false, 'aria-invalid': error ? 'true' : false });
    return h('div', { class: `wfield ${className}`.trim() }, h('label', { for: id }, label), element,
      error ? h('p', { class: 'werr', id: noteId, role: 'alert' }, error) : hint ? h('p', { class: 'whint', id: noteId }, hint) : null);
  }
  const line = (label, value, { note, detail, total = false, wraps = false } = {}) => h('div', { class: total ? 'wsum' : '' }, h('dt', {}, label, note ? h('small', {}, note) : null), h('dd', { class: wraps ? 'wwrap' : '' }, value, detail));

  // One radio per token; with a single choice there is nothing to pick.
  function picker(legend, choices, selectedId, onPick) {
    if (choices.length < 2) return null;
    return h('fieldset', { class: 'wpick' }, h('legend', { class: 'sr-only' }, legend), choices.map(({ asset, label }, index) => h('label', { title: asset.assetId },
      h('input', { type: 'radio', name: 'w-asset', id: `w-asset-${index}`, value: asset.assetId, checked: asset.assetId === selectedId, onChange: () => onPick(asset.assetId) }), h('span', {}, label))));
  }
  // One card per choice. label is a text or an element, detail a text.
  const radios = ({ name, legend, isLegendShown = false, choices, selected, onPick }) => h('fieldset', { class: 'wchoices' }, h('legend', { class: isLegendShown ? 'wstrong' : 'sr-only' }, legend), choices.map(({ value, label, detail }, index) => h('label', { class: 'wchoice' },
    h('input', { type: 'radio', name, id: `${name}-${index}`, value, checked: value === selected, onChange: () => onPick(value) }), h('span', {}, h('b', {}, label), h('small', {}, detail)))));
  const nameOf = (asset, assets) => labelOf(asset, assets, t), shortNameOf = (asset, assets) => tickerOf(asset, assets, t);
  return { nameOf, shortNameOf, tokenNotices, imitationLine, h, t, fill, fillNodes, radios, glyph, mark, button, squareButton, when, clock, capital, sats, bitcoin, unitOf, withUnit, euroLine, network, testLine, page, heading, flowHeader, alert, section, readOnly, assetCard, movementList, field, line, picker, language };
}
