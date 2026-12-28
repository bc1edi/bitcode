// Original bitcode helper: views re-render whole, so a repaint of the same page puts back what the user had there.
// Pages opt in with data-place; controls that must keep focus and <details> that must stay open need an id.
function readFocus(root) {
  const active = document.activeElement;
  if (!active?.id || !root.contains(active)) return null;
  const { id, selectionStart = null, selectionEnd = null } = active;
  return { id, selectionStart, selectionEnd };
}

function restoreFocus(root, { id, selectionStart, selectionEnd }) {
  const element = root.querySelector(`#${CSS.escape(id)}`);
  if (!element) return;
  element.focus({ preventScroll: true });
  if (selectionStart !== null) element.setSelectionRange(selectionStart, selectionEnd);
}

export function repaint(root, paint) {
  const before = root.querySelector('[data-place]'), place = before?.dataset.place, scrollTop = before?.scrollTop;
  const focus = readFocus(root), openIds = [...root.querySelectorAll('details[id][open]')].map(details => details.id);
  paint();
  const after = root.querySelector('[data-place]');
  if (!place || !after) return;
  if (after.dataset.place !== place) { after.classList.add('is-entering'); after.querySelector('h1')?.focus({ preventScroll: true }); return; }
  for (const id of openIds) root.querySelector(`#${CSS.escape(id)}`)?.setAttribute('open', '');
  after.scrollTop = scrollTop;
  if (focus) restoreFocus(root, focus);
}
