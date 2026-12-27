// Original bitcode overlays (not a port): the confirm dialog and the shared open/close motion of every <dialog>.
// Opening is pure CSS (@starting-style). Closing calls close() at once, so the page is usable and focus is back
// straight away, while the "kit: overlays" exit transition fades the dialog out of the top layer.
let confirmDialogCount = 0;

function exitFinished(dialog) {
  getComputedStyle(dialog).opacity; // flushes style so the exit transition exists before it is awaited
  return Promise.all(dialog.getAnimations().map(animation => animation.finished.catch(() => {})));
}

export function closeDialog(dialog, returnValue) {
  if (!dialog?.open) return Promise.resolve();
  dialog.close(returnValue);
  return exitFinished(dialog);
}

// For dialogs built for one use: the element leaves the DOM once its exit has played, not when it closes.
export function removeAfterClose(dialog, onClosed) {
  dialog.addEventListener('close', () => {
    onClosed?.();
    exitFinished(dialog).then(() => { if (!dialog.open) dialog.remove(); });
  });
}

// Views re-render whole on backend events, so the opener may be replaced while the dialog is open. Its position
// under the nearest ancestor with an id finds the replacement, accepted only when it carries the same name.
const accessibleName = element => element.getAttribute('aria-label') ?? element.textContent;

function locate(element) {
  const steps = [];
  let node = element;
  while (node.parentElement && !node.id) { steps.unshift([...node.parentElement.children].indexOf(node)); node = node.parentElement; }
  return { element, rootId: node.id, steps, name: accessibleName(element) };
}

function relocate({ element, rootId, steps, name }) {
  if (element.isConnected) return element;
  let node = rootId ? document.getElementById(rootId) : null;
  for (const index of steps) node = node?.children[index];
  return node && accessibleName(node) === name ? node : null;
}

// An opener that only shows while its row is hovered or focused (a row's trash icon) cannot take focus on its own:
// focusing the nearest focusable ancestor first brings it back.
function restoreFocus(openerLocation) {
  const opener = openerLocation && relocate(openerLocation);
  if (typeof opener?.focus !== 'function' || document.activeElement === opener) return;
  opener.focus();
  if (document.activeElement === opener) return;
  opener.parentElement?.closest('[tabindex], button, a[href]')?.focus();
  opener.focus();
}

// Shows a dialog built for one use; closing it returns focus to the control that opened it.
function showOnce(dialog, onClosed) {
  const opener = document.activeElement && document.activeElement !== document.body ? locate(document.activeElement) : null;
  removeAfterClose(dialog, () => { restoreFocus(opener); onClosed?.(); });
  document.body.append(dialog);
  dialog.showModal();
}

let panelCount = 0;
// A titled panel that Esc and its close button dismiss. The title takes the initial focus, so it is read first.
export function showPanel(h, { title, lead = null, closeButton, className = '' }, ...content) {
  const titleId = `kpanel-title-${++panelCount}`;
  const dialog = h('dialog', { class: `kpanel ${className}`.trim(), 'aria-labelledby': titleId },
    h('header', { class: 'kpanel-head' }, lead, h('h2', { id: titleId, tabindex: '-1', autofocus: true }, title), closeButton(() => closeDialog(dialog))), content);
  showOnce(dialog);
  return dialog;
}

// Resolves true only for the confirm button; Esc, Cancel and closing the window resolve false.
// The safe button takes the initial focus, and focus goes back to the control that opened the dialog.
export function confirmDialog(h, { title, body, confirmLabel, cancelLabel, danger = false }) {
  const titleId = `kconfirm-title-${++confirmDialogCount}`, bodyId = `kconfirm-body-${confirmDialogCount}`;
  const dialog = h('dialog', { class: `kconfirm${danger ? ' danger' : ''}`, 'aria-labelledby': titleId, 'aria-describedby': body ? bodyId : false },
    h('h2', { id: titleId, class: 'kconfirm-title' }, title),
    body ? h('p', { id: bodyId, class: 'kconfirm-body' }, body) : null,
    h('div', { class: 'kconfirm-actions' },
      h('button', { type: 'button', class: 'btn', autofocus: true, onClick: () => closeDialog(dialog, 'cancel') }, cancelLabel),
      h('button', { type: 'button', class: `btn ${danger ? 'danger' : 'primary'}`, onClick: () => closeDialog(dialog, 'confirm') }, confirmLabel)));
  return new Promise(resolve => showOnce(dialog, () => resolve(dialog.returnValue === 'confirm')));
}
