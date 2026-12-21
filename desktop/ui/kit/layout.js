// Original bitcode components for resizable layouts.

const clampTo = (value, { min, max }) => Math.min(max, Math.max(min, Math.round(value)));

// A vertical window splitter (WAI-ARIA separator) that sizes the pane named in `controls`.
// grows: 'right' when dragging right widens the pane (a handle on its right edge), 'left' for a handle on its left edge.
// onPreview gets raw, unclamped widths once per frame while dragging; onCommit gets the width to keep.
export function splitter(h, { label, hint, controls, grows = 'right', className = '', getWidth, getBounds, onPreview, onCommit, onReset, step = 16, largeStep = 64 }) {
  const direction = grows === 'right' ? 1 : -1;
  let drag = null, frame = 0, pendingWidth = null;
  const flushPreview = () => { frame = 0; if (drag && pendingWidth != null) onPreview(pendingWidth); };
  const finishDrag = () => {
    if (!drag) return;
    cancelAnimationFrame(frame); frame = 0;
    const moved = pendingWidth != null, width = pendingWidth;
    drag = null; pendingWidth = null;
    delete handle.dataset.dragging;
    document.documentElement.classList.remove('kresizing');
    if (moved) onCommit(width, { source: 'pointer' });
  };
  const onKeydown = event => {
    const bounds = getBounds(), current = getWidth(), stride = event.shiftKey ? largeStep : step;
    const target = { ArrowRight: current + direction * stride, ArrowLeft: current - direction * stride, Home: bounds.min, End: bounds.max }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    onCommit(clampTo(target, bounds), { source: 'keyboard' });
  };
  const handle = h('div', {
    class: `ksplit ${className}`.trim(), role: 'separator', tabindex: 0, 'aria-orientation': 'vertical', 'aria-label': label, 'aria-controls': controls, title: hint,
    onPointerdown: event => {
      if (event.button !== 0) return;
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      drag = { startX: event.clientX, startWidth: getWidth() };
      handle.dataset.dragging = '';
      document.documentElement.classList.add('kresizing');
    },
    onPointermove: event => {
      if (!drag) return;
      pendingWidth = drag.startWidth + direction * (event.clientX - drag.startX);
      frame ||= requestAnimationFrame(flushPreview);
    },
    onPointerup: finishDrag, onPointercancel: finishDrag, onLostpointercapture: finishDrag,
    onDblclick: () => onReset(),
    onKeydown
  });
  return handle;
}

export function setSplitterValue(handle, { width, min, max }) {
  handle.setAttribute('aria-valuenow', String(width));
  handle.setAttribute('aria-valuemin', String(min));
  handle.setAttribute('aria-valuemax', String(Math.max(min, max)));
  handle.setAttribute('aria-valuetext', `${width} px`);
}

const REVEAL_MARGIN = 24;

// A horizontal scroller that fades the edge (or edges) where more content is hidden.
// revealSelector names the child kept in view whenever the scroller changes size (the selected tab).
export function fadeScroller(h, { revealSelector, ...attributes }, ...children) {
  const scroller = h('div', { ...attributes, class: `kfade-x ${attributes.class || ''}`.trim() }, ...children);
  const revealSelected = () => {
    const selected = revealSelector && scroller.querySelector(revealSelector); if (!selected) return;
    const start = selected.offsetLeft - REVEAL_MARGIN, end = selected.offsetLeft + selected.offsetWidth + REVEAL_MARGIN;
    if (start < scroller.scrollLeft) scroller.scrollLeft = start;
    else if (end > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = end - scroller.clientWidth;
  };
  const markOverflow = () => {
    const hiddenStart = scroller.scrollLeft > 1, hiddenEnd = scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1;
    const overflow = hiddenStart && hiddenEnd ? 'both' : hiddenStart ? 'start' : hiddenEnd ? 'end' : null;
    if (overflow) scroller.dataset.overflow = overflow; else delete scroller.dataset.overflow;
  };
  scroller.addEventListener('scroll', markOverflow, { passive: true });
  scroller.addEventListener('wheel', event => {
    if (event.deltaX || !event.deltaY || scroller.scrollWidth <= scroller.clientWidth) return;
    event.preventDefault();
    scroller.scrollLeft += event.deltaY;
  }, { passive: false });
  const observer = new ResizeObserver(() => { if (!scroller.isConnected) return observer.disconnect(); revealSelected(); markOverflow(); });
  observer.observe(scroller);
  return scroller;
}
