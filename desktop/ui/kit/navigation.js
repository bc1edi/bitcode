// Ported from UI Stacks Tabs, pill variant (MIT, see THIRD_PARTY.md). The motion/react spring that slides
// the indicator became a WAAPI transform animation; views re-render on every change, so the last indicator
// position per tab list is remembered here to glide from it.
const lastIndicatorByList = new Map();
const focusPendingByList = new Set();
const GLIDE_MS = 260;
const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const tabId = (listId, value) => `${listId}-tab-${value}`;

function placeIndicator(list, indicator, listId) {
  const selected = list.querySelector('[role="tab"][aria-selected="true"]');
  if (!selected) { indicator.hidden = true; return; }
  const next = { x: selected.offsetLeft, width: selected.offsetWidth, value: selected.dataset.value };
  const previous = lastIndicatorByList.get(listId);
  const now = performance.now();
  // A view can re-render again while the indicator is still gliding; the new indicator picks the glide up where it was.
  const glide = previous && previous.value !== next.value ? { from: previous, startedAt: now }
    : previous?.glide && now - previous.glide.startedAt < GLIDE_MS ? previous.glide : null;
  lastIndicatorByList.set(listId, { ...next, glide });
  Object.assign(indicator.style, { width: `${next.width}px`, transform: `translateX(${next.x}px)` });
  indicator.hidden = false;
  if (focusPendingByList.delete(listId)) selected.focus();
  if (!glide || prefersReducedMotion()) return;
  const animation = indicator.animate([
    { transform: `translateX(${glide.from.x}px) scaleX(${glide.from.width / next.width})` },
    { transform: `translateX(${next.x}px) scaleX(1)` }
  ], { duration: GLIDE_MS, easing: 'cubic-bezier(.22, 1, .36, 1)' });
  animation.currentTime = now - glide.startedAt;
}

// items: [{ value, label, count? }]. Arrow keys, Home and End move the selection (automatic activation).
export function tabs(h, { id: listId, items, value, label, onChange }) {
  const indicator = h('span', { class: 'ktab-indicator', 'aria-hidden': 'true', hidden: true });
  const select = (nextValue, { focus = false } = {}) => {
    if (nextValue === value) return;
    if (focus) focusPendingByList.add(listId);
    onChange(nextValue);
  };
  const onKeydown = event => {
    const index = items.findIndex(item => item.value === value);
    const target = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: items.length - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    select(items[(target + items.length) % items.length].value, { focus: true });
  };
  const list = h('div', { class: 'ktabs ktablist', role: 'tablist', 'aria-label': label, onKeydown }, indicator,
    items.map(item => h('button', {
      type: 'button', role: 'tab', class: 'ktab', id: tabId(listId, item.value), 'data-value': item.value,
      'aria-selected': String(item.value === value), tabindex: item.value === value ? '0' : '-1', onClick: () => select(item.value, { focus: true })
    }, h('span', {}, item.label), item.count != null ? h('span', { class: 'ktab-count num' }, item.count) : null)));
  const observer = new ResizeObserver(() => {
    if (!list.isConnected) return observer.disconnect();
    placeIndicator(list, indicator, listId);
  });
  observer.observe(list);
  return list;
}

export function asTabPanel(element, listId, value) {
  if (!(element instanceof Element)) return element;
  element.setAttribute('role', 'tabpanel');
  element.setAttribute('aria-labelledby', tabId(listId, value));
  return element;
}
