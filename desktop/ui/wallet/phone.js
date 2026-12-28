// The phone column of the Wallet page (docs/plans/desktop-wallet-contract.md, "Wallet del telefono"): what the chosen phone
// shares, read only, which phone is shown and the encrypted copies kept here. Nothing in it can move money.
import { createPhoneCopies } from './phone-copies.js';

const SHOWN_MOVEMENTS = 3, STALE_AFTER_MS = 86_400_000;
const CHOICE_SEEN_KEY = 'bitcode.phoneChoiceSeen';
const choiceSeen = () => { try { return localStorage.getItem(CHOICE_SEEN_KEY) === '1'; } catch { return false; } };
const rememberChoice = () => { try { localStorage.setItem(CHOICE_SEEN_KEY, '1'); } catch {} };

export const newPhoneState = () => ({ data: null, error: null, isChoosing: false, isChoiceSeen: false, picked: null, managing: null, deleting: null, releasing: null, releaseTo: null, busy: false, problem: null });

/** 'unknown' without a date, 'old' after a day. The balance stays visible, with its date in front. */
export const ageOf = (at, now = Date.now()) => (at == null ? 'unknown' : now - at >= STALE_AFTER_MS ? 'old' : 'recent');

export function createPhoneSection({ parts, W, api, toast, errorText, rerender, reload, linkPhone, refresh }) {
  const { h, t, fill, fillNodes, glyph, mark, button, when, alert, section, readOnly, assetCard, movementList, radios } = parts;
  const P = W.phone;
  const focus = id => { if (id) document.getElementById(id)?.focus(); };
  const problemText = error => ({ NOT_FOUND: t('wa_ph_notFound'), UNAVAILABLE: t('wa_ph_notSaved') }[error.code] || errorText(error));

  // Every command answers with the new list, so the column never shows a copy that has just been deleted.
  async function run(command, { done, focusId }) {
    if (P.busy) return;
    P.busy = true; P.problem = null; rerender();
    let isDone = false;
    try {
      P.data = await command(async (method, params) => (P.data = await api(method, params)));
      Object.assign(P, { deleting: null, releasing: null, isChoosing: false, picked: null });
      isDone = true;
    } catch (error) { P.problem = problemText(error); }
    P.busy = false; rerender();
    if (isDone) { toast(done); focus(document.getElementById(focusId) ? focusId : 'w-phone'); } else focus('w-phone-problem');
    reload();
  }
  const copies = createPhoneCopies({ parts, state: P, run, redraw: rerender, focus });

  const retry = id => button(t('wa_retry'), { id, onClick: refresh });
  const invitation = (title, body, action) => h('div', { class: 'wbox wpad wstack' }, h('div', {}, h('b', { class: 'wstrong wbreak' }, title), h('p', { class: 'wnote' }, body)), action ? h('div', {}, action) : null);
  const nameNode = name => h('bdi', {}, name);

  // It opens by itself once, when a second phone is linked and nobody has chosen yet.
  const isChoosing = () => P.data?.phones.length > 1 && (P.isChoosing || (P.data.chosen === null && !P.isChoiceSeen && !choiceSeen()));
  function closeChooser() { Object.assign(P, { isChoosing: false, isChoiceSeen: true, picked: null, problem: null }); rememberChoice(); }
  function openChooser() { P.isChoosing = true; P.problem = null; rerender(); focus('w-choose'); }
  function chooser() {
    const { phones, selected } = P.data, picked = P.picked ?? selected ?? phones[0].deviceId;
    const choose = event => {
      event.preventDefault();
      const name = phones.find(({ deviceId }) => deviceId === picked)?.name;
      return run(async invoke => { const list = await invoke('wallet.choosePhone', { deviceId: picked }); closeChooser(); return list; }, { done: fill('wa_ph_nowShown', { name }), focusId: 'w-phone-change' });
    };
    return h('form', { class: 'wbox wpad wstack', onSubmit: choose }, h('div', {}, h('b', { class: 'wstrong', id: 'w-choose', tabindex: '-1' }, t('wa_ph_which')), h('p', { class: 'wnote' }, fill('wa_ph_whichBody', { n: phones.length }))),
      radios({ name: 'w-phone-choice', legend: t('wa_ph_whichLegend'), selected: picked, onPick: deviceId => { P.picked = deviceId; rerender(); },
        choices: phones.map(phone => ({ value: phone.deviceId, label: nameNode(phone.name), detail: `${t(phone.sharing ? 'wa_ph_sharing' : 'wa_ph_notSharing')} ${fill('wa_ph_lastAccess', { when: when(phone.lastAccessAt) })}` })) }),
      h('div', { class: 'wbtns' }, button(t('wa_ph_show'), { variant: 'primary', type: 'submit', id: 'w-phone-show', busy: P.busy }), button(t('cancel'), { variant: 'ghost', id: 'w-phone-cancel', disabled: P.busy, onClick: () => { closeChooser(); rerender(); focus('w-phone-change'); } })));
  }

  function shownPhone({ name, at }) {
    const change = P.data?.phones.length > 1 ? h('button', { type: 'button', class: 'wlink', id: 'w-phone-change', onClick: openChooser }, t('wa_ph_change')) : null;
    if (!name) return change && h('p', { class: 'wnote' }, change);
    return h('p', { class: 'wnote wbreak' }, at ? fillNodes('wa_ph_updated', { name: nameNode(name), when: when(at) }) : fillNodes('wa_ph_shownPhone', { name: nameNode(name) }), ' ', change);
  }
  function copyCard(isSharing) {
    if (P.error) return copies.unreadable(retry('w-copies-retry'));
    return P.data && copies.linkedCard(P.data.copies.find(({ deviceId }) => deviceId === P.data.selected), { isSharing });
  }
  const AGE_NOTICES = {
    old: at => alert({ lead: glyph('clock'), title: fill('wa_ph_stale', { when: when(at) }), body: t('wa_ph_staleBody') }),
    unknown: () => alert({ lead: glyph('clock'), title: t('wa_ph_noDate'), body: t('wa_ph_noDateBody') }),
    recent: () => null,
  };
  const shared = (phone, price) => [AGE_NOTICES[ageOf(phone.at)](phone.at),
    h('div', { class: 'wbox wphone' }, h('div', { class: 'wassets' }, phone.assets.map(asset => assetCard(asset, price, { assets: phone.assets }))),
      h('div', { class: 'wkeys' }, mark('key'), h('span', {}, h('b', {}, t('wa_keysBold')), ' ', t('wa_keysBody')))),
    copyCard(true),
    phone.movements.length ? [h('div', { class: 'wsec-h' }, h('h3', {}, t('wa_phoneMovements'))), movementList(phone.movements.slice(0, SHOWN_MOVEMENTS), phone.assets)] : null,
    shownPhone(phone)];
  const VIEWS = {
    shared, unavailable: () => alert({ lead: glyph('warning'), title: t('wa_ph_unavailable'), body: t('wa_ph_unavailableBody'), actions: [retry('w-phone-retry')] }),
    not_shared: phone => [invitation(phone.name ? fillNodes('wa_phoneNotShared', { name: nameNode(phone.name) }) : t('wa_phoneNotSharedAnon'), t('wa_phoneNotSharedBody')), copyCard(false), P.data?.phones.length > 1 ? shownPhone({}) : null],
    not_linked: () => [invitation(t('wa_phoneNone'), t('wa_phoneNoneBody'), button(t('wa_linkPhone'), { id: 'w-link-phone', onClick: linkPhone })), P.error ? copies.unreadable(retry('w-copies-retry')) : null],
  };

  function view({ phone, price }) {
    const isReadable = phone.status !== 'unavailable', choosing = isReadable && isChoosing();
    const problem = P.problem ? h('div', { role: 'alert', id: 'w-phone-problem', tabindex: '-1' }, alert({ lead: glyph('warning'), title: P.problem })) : null;
    return section('w-phone', t('wa_phone'), { lead: glyph('phone'), className: 'wphonesec', extra: phone.status === 'shared' && !choosing ? readOnly('wa_readOnly') : null },
      problem, choosing ? chooser() : [VIEWS[phone.status](phone, price), isReadable && P.data ? copies.others(P.data, phone.status === 'not_linked' ? null : P.data.selected) : null]);
  }
  async function read() {
    try { P.data = await api('wallet.phones'); P.error = null; } catch (error) { P.data = null; P.error = error; }
  }
  return { view, read };
}
