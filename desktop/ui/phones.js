// Linked phones (docs/mobile-protocol.md, "Linking a phone"): the list in Remote access, and one dialog that shows
// the QR code and then asks the user to compare the numbers. Neither the code nor the QR text is logged or stored.
import { encode } from 'uqr';
import { t, errorText } from './i18n.js';
import { $, api, confirmAction, fill, fmtTime, guard, h, toast } from './dom.js';
import { button } from './kit/actions.js';
import { emptyState } from './kit/feedback.js';
import { closeDialog, removeAfterClose } from './kit/overlays.js';
import { S } from './state.js';

const MAX_PHONES = 8, QUIET_ZONE = 4, MODULE_PX = 5;
const SVG_NS = 'http://www.w3.org/2000/svg';
// A phone chooses its own name: a plain split keeps "$&" and similar text literal, which String.replace would expand.
const withName = (key, name) => t(key).split('{p}').join(name);
const clock = ms => { const seconds = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`; };
// Main sends UNAVAILABLE without a text when the list of phones cannot be read or written.
const isListUnavailable = error => error.code === 'UNAVAILABLE' && error.message === error.code;

export function lanErrorText(message) {
  if (/EADDRINUSE/.test(message)) return t('ph_errPort');
  if (/No private LAN address/.test(message)) return t('ph_errAddress');
  if (/openssl/.test(message)) return t('ph_errOpenssl');
  return message;
}

// ---------- list ----------
let list = { state: 'loading', phones: [] };
// Main hides a blocked phone from the list, so this window remembers which revocations still have to reach the disk.
const unsavedRevocations = new Map();
let onStatus = () => {};

async function readList() {
  try { return { state: 'ready', phones: await api('phones.list') }; }
  catch (error) { return { state: isListUnavailable(error) ? 'damaged' : 'error', phones: [], message: errorText(error) }; }
}
export async function refreshPhones() {
  const [status, next] = await Promise.all([api('phones.status'), readList()]);
  S.lan = status; list = next;
  onStatus(); drawList();
}
// Phones reconnect while the user types in the page: only this block is replaced, and focus stays on the same control.
function drawList() {
  const box = $('phones'); if (!box) return;
  const focusedKey = box.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  fill(box, listContent());
  if (focusedKey) (box.querySelector(`[data-key="${CSS.escape(focusedKey)}"]`) || $('phone-link'))?.focus();
}

const revoke = async ({ deviceId, name }) => {
  try {
    await api('phones.revoke', { deviceId });
    unsavedRevocations.delete(deviceId); toast(withName('ph_revoked', name));
  } catch (error) {
    if (error.code === 'UNAVAILABLE') unsavedRevocations.set(deviceId, name);
    else { if (error.code === 'DEVICE_NOT_LINKED') unsavedRevocations.delete(deviceId); throw error; }
  } finally { await refreshPhones(); }
};
const askRevoke = guard(async phone => {
  if (await confirmAction({ title: withName('ph_revokeTitle', phone.name), body: t('ph_revokeBody'), confirmLabel: t('ph_revoke'), danger: true })) await revoke(phone);
});

const alertCard = (title, text, action, detail) => h('div', { class: 'card warnc phone-alert', role: 'alert' },
  h('div', {}, title ? h('b', {}, title) : null, h('p', {}, text), detail ? h('p', { class: 'mono' }, detail) : null), action);

const phoneRow = phone => h('li', {},
  h('div', { class: 'phone-id' }, h('bdi', { class: 'phone-name' }, phone.name),
    h('span', { class: 'phone-dates' }, h('span', {}, `${t('ph_linkedAt')} ${fmtTime(phone.linkedAt)}`),
      h('span', {}, `${t('ph_lastAccess')} ${fmtTime(phone.lastAccessAt)}`))),
  button(h, { label: t('ph_revoke'), size: 'sm', variant: 'danger', 'aria-label': `${t('ph_revoke')} ${phone.name}`, 'data-key': phone.deviceId, onClick: () => askRevoke(phone) }));

function listContent() {
  const { state, phones } = list, isFull = phones.length >= MAX_PHONES;
  const unsaved = [...unsavedRevocations].map(([deviceId, name]) => alertCard(null, withName('ph_unsaved', name),
    button(h, { label: t('ph_retry'), size: 'sm', 'data-key': `retry-${deviceId}`, onClick: guard(() => revoke({ deviceId, name })) })));
  if (state === 'loading') return [h('p', { class: 'status' }, '…')];
  if (state === 'damaged') return [unsaved, alertCard(t('ph_damaged'), t('ph_damagedText'),
    button(h, { label: t('ph_retry'), size: 'sm', 'data-key': 'retry-list', onClick: guard(refreshPhones) }), `${S.info?.home || '~/.bitcode'}/desktop/lan-devices.json`)];
  if (state === 'error') return [unsaved, alertCard(null, list.message, button(h, { label: t('ph_retry'), size: 'sm', 'data-key': 'retry-list', onClick: guard(refreshPhones) }))];
  return [unsaved,
    phones.length ? h('ul', { class: 'phones' }, phones.map(phoneRow))
      : h('div', { class: 'card' }, emptyState(h, { key: 'phones', title: t('ph_none'), description: t('ph_noneHint'), headingLevel: 3 })),
    h('div', { class: 'row phone-actions' },
      h('button', { type: 'button', id: 'phone-link', class: 'btn primary', 'data-key': 'link', disabled: isFull, 'aria-describedby': isFull ? 'phone-full' : false, onClick: openLinkDialog }, t('ph_link')),
      isFull ? h('span', { id: 'phone-full', class: 'phone-note' }, t('ph_full')) : null)];
}

// onServerStatus runs when S.lan has been read again, so the page can update its own server row.
export function phonesSection(onServerStatus) {
  onStatus = onServerStatus;
  guard(refreshPhones)();
  return [h('div', { class: 'section' }, t('ph_title')), h('p', { class: 'phone-lead' }, `${t('ph_lead')} ${t('ph_assisted')}`),
    h('div', { id: 'phones' }, listContent())];
}

// ---------- QR code and confirmation ----------
// Dark on light with its margin in both themes: many cameras cannot read an inverted code.
function qrImage(text) {
  const { data, size } = encode(text, { ecc: 'M', border: 0 }), side = size + 2 * QUIET_ZONE;
  const svg = document.createElementNS(SVG_NS, 'svg'), path = document.createElementNS(SVG_NS, 'path');
  for (const [name, value] of Object.entries({ viewBox: `0 0 ${side} ${side}`, width: side * MODULE_PX, height: side * MODULE_PX, 'shape-rendering': 'crispEdges', role: 'img', 'aria-label': t('ph_qrLabel') })) svg.setAttribute(name, value);
  path.setAttribute('d', data.flatMap((row, y) => row.map((isDark, x) => (isDark ? `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z` : ''))).join(''));
  svg.append(path);
  return svg;
}

// step: loading | code | codeExpired | failed | request | requestExpired. One dialog per window.
let link = null, endedPairingId = null;

function openDialog() {
  const dialog = h('dialog', { class: 'kconfirm phone-link', 'aria-labelledby': 'phone-link-title' });
  link = { dialog, step: 'loading', releaseOnClose: true, deciding: false, timer: null, pairingId: null };
  const opened = link;
  // The close event waits for the next frame, which a covered window may not get for a while: Esc must deny at once.
  dialog.addEventListener('cancel', () => finish(opened));
  removeAfterClose(dialog, () => {
    finish(opened);
    // The list may have been redrawn meanwhile, and then the browser has no opener to give the focus back to.
    if (document.activeElement === document.body || dialog.contains(document.activeElement)) $('phone-link')?.focus();
  });
  document.body.append(dialog); dialog.showModal();
  return opened;
}
// Closing cancels an unused code and denies a waiting phone, unless the request was already decided.
function finish(opened) {
  if (link !== opened) return;
  link = null; endedPairingId = opened.pairingId; clearInterval(opened.timer);
  if (opened.releaseOnClose) guard(() => api('phones.pair.close'))();
}
function closeLink({ release = true } = {}) {
  const opened = link; if (!opened) return;
  opened.releaseOnClose &&= release;
  finish(opened); closeDialog(opened.dialog);
}

// The title takes the focus at each step: the request can appear while the user is typing, and a stray Enter or Space must not decide it.
// content is a function so that a countdown it starts comes after the previous one has been stopped.
function show(step, title, content) {
  link.step = step; clearInterval(link.timer);
  const heading = h('h2', { id: 'phone-link-title', class: 'kconfirm-title', tabindex: '-1' }, title);
  fill(link.dialog, heading, content());
  heading.focus();
}
function countdown(key, expiresInMs, onEnd) {
  const deadline = Date.now() + expiresInMs, value = h('span', { class: 'num' }, clock(expiresInMs));
  const opened = link;
  opened.timer = setInterval(() => {
    const left = deadline - Date.now();
    value.textContent = clock(left);
    if (left <= 0) { clearInterval(opened.timer); if (link === opened) onEnd(); }
  }, 500);
  return h('p', { class: 'phone-countdown', role: 'timer' }, `${t(key)} `, value);
}
const actions = (...buttons) => h('div', { class: 'kconfirm-actions' }, buttons);
const closeAction = () => button(h, { label: t('close'), onClick: () => closeLink() });
const newCodeAction = label => button(h, { label, variant: 'primary', onClick: () => requestCode() });

function openLinkDialog() { if (!link) { openDialog(); requestCode(); } }

async function requestCode() {
  const opened = link;
  opened.releaseOnClose = true;
  show('loading', t('ph_link'), () => [h('p', { class: 'kconfirm-body', role: 'status' }, t('ph_preparing')), actions(closeAction())]);
  try {
    const { text, expiresInMs } = await api('phones.pair.open');
    // Closed while the server was starting: the code must not outlive its window.
    if (link !== opened) return guard(() => api('phones.pair.close'))();
    show('code', t('ph_link'), () => [h('p', { class: 'kconfirm-body' }, t('ph_scan')),
      h('div', { class: 'phone-qr' }, qrImage(text)),
      countdown('ph_expiresIn', expiresInMs, showCodeExpired),
      h('p', { class: 'phone-note' }, t('ph_codeOnce')), actions(closeAction())]);
  } catch (error) {
    if (link !== opened) return;
    opened.releaseOnClose = false;
    // The phone's request arrived first, possibly for a code shown by another window.
    if (error.code === 'PAIRING_PENDING') return checkRequest();
    const reason = isListUnavailable(error) ? t('ph_damaged') : error.code === 'DEVICE_LIMIT' ? t('ph_full') : lanErrorText(errorText(error));
    showFailure(reason);
  }
  guard(refreshPhones)();
}
function showCodeExpired() {
  show('codeExpired', t('ph_codeExpired'), () => [h('p', { class: 'kconfirm-body' }, t('ph_codeExpiredText')), actions(closeAction(), newCodeAction(t('ph_newCode')))]);
}
function showFailure(reason) {
  show('failed', t('ph_failed'), () => [h('p', { class: 'kconfirm-body', role: 'alert' }, reason), actions(closeAction(), newCodeAction(t('ph_retry')))]);
}

function showRequest({ pairingId, name, address, number, expiresInMs }) {
  // A status read before the decision may arrive after it.
  if (pairingId === endedPairingId || (link?.pairingId === pairingId && link.step === 'request')) return;
  if (!link) openDialog();
  link.pairingId = pairingId; link.releaseOnClose = true;
  const problem = h('p', { class: 'phone-problem', role: 'alert' });
  const choices = [button(h, { label: t('ph_deny'), onClick: () => decide(false) }), button(h, { label: t('ph_confirm'), onClick: () => decide(true) })];
  const opened = link;
  const decide = async approve => {
    opened.deciding = true; problem.textContent = '';
    for (const choice of choices) choice.disabled = true;
    try {
      await api('phones.pair.resolve', { pairingId, approve });
      if (link === opened) closeLink({ release: false });
      toast(withName(approve ? 'ph_linked' : 'ph_denied', name));
    } catch (error) {
      if (error.code === 'PAIRING_NOT_FOUND') { if (link === opened) showRequestExpired(); }
      else problem.textContent = isListUnavailable(error) ? t('ph_notSaved') : error.code === 'DEVICE_LIMIT' ? t('ph_full') : errorText(error);
      for (const choice of choices) choice.disabled = false;
    } finally { opened.deciding = false; guard(refreshPhones)(); }
  };
  show('request', t('ph_requestTitle'), () => [
    h('p', { class: 'kconfirm-body' }, t('ph_compare')),
    h('p', { class: 'phone-number num', role: 'img', 'aria-label': `${t('ph_number')} ${[...number].join(' ')}` }, h('span', {}, number.slice(0, 3)), h('span', {}, number.slice(3))),
    h('dl', { class: 'kappr-details' }, h('dt', {}, t('ph_name')), h('dd', {}, h('bdi', {}, name)), h('dt', {}, t('wb_lanAddress')), h('dd', { class: 'mono' }, address)),
    h('p', { class: 'phone-note' }, t('ph_assisted')), problem,
    countdown('ph_timeLeft', expiresInMs, () => { if (!opened.deciding) showRequestExpired(); }), actions(...choices)]);
}
function showRequestExpired() {
  show('requestExpired', t('ph_requestExpired'), () => [h('p', { class: 'kconfirm-body' }, t('ph_requestExpiredText')), actions(closeAction(), newCodeAction(t('ph_newCode')))]);
}

// Every window shows the request, so a decision taken in another one closes this dialog.
async function checkRequest() {
  const { pending, running } = S.lan = await api('phones.status');
  if (pending) return showRequest(pending);
  if (!link || link.deciding) return;
  if (link.step === 'request') closeLink({ release: false });
  else if (link.step === 'code' && !running) showFailure(t('ph_stopped'));
}
window.bitcode.subscribe(({ channel }) => {
  if (channel !== 'lan') return;
  guard(checkRequest)();
  if ($('phones')) guard(refreshPhones)();
});
// After a reload the request is still waiting in the main process, while the QR code that was on screen is gone.
export async function resumePairing() {
  if (S.settings?.remoteMode !== 'lan') return;
  await checkRequest();
  if (!link && !S.mini) await api('phones.pair.close');
}
