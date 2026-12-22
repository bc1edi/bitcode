import { clamp, damping, mix, smoothstep } from "./maths.mjs";

// The scroll position drives one value along a path of chapters. Inside a chapter the page scrolls so that
// everything can be read; between two chapters the text stays in place and the camera flies.
// Native scrolling stays the source of truth: keyboard, scrollbar, touch, search and links keep working.
const WHEEL_LAMBDA = 9;
const HOLD_DRIFT = 0.12;
const DWELL = 0.06;
const SNAP_DELAY = 170;
const TEXT_LEAVES = 0.36;
const TEXT_ARRIVES = 0.62;
const LINE_PX = 33;

const layoutTop = (element) => {
  let top = 0;
  for (let node = element; node; node = node.offsetParent) top += node.offsetTop;
  return top;
};
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

function scrollsInside(target, deltaY) {
  for (let node = target; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
    if (node.scrollHeight <= node.clientHeight + 1) continue;
    if (!/auto|scroll/.test(getComputedStyle(node).overflowY)) continue;
    if (deltaY > 0 ? node.scrollTop + node.clientHeight < node.scrollHeight - 1 : node.scrollTop > 0) return true;
  }
  return false;
}

export function createNavigation({ labels, onInput }) {
  const root = document.documentElement;
  const header = document.querySelector(".site-header");
  const footer = document.querySelector(".site-footer");
  const elements = [...document.querySelectorAll("[data-chapter]")];
  const narrow = matchMedia("(max-width: 699px)");
  const chapters = elements.map((element) => ({ element, start: 0, end: 0, top: 0, styled: false }));
  const view = { height: 0, headerHeight: 0, limit: 0, footerTop: 0 };
  const state = { chapter: 0, flight: 0, inFlight: false, along: 0, closing: 0, direction: 1 };
  let target = null;
  let tween = null;
  let written = scrollY;
  let lastInput = 0;
  let touching = false;
  let enabled = false;

  const rail = document.createElement("nav");
  rail.className = "chapter-rail";
  rail.setAttribute("aria-label", labels.chapters);
  const stops = chapters.map(({ element }, index) => {
    const name = index ? element.querySelector(".eyebrow, h2").textContent.trim() : "bitcode";
    const button = document.createElement("button");
    button.type = "button";
    button.append(Object.assign(document.createElement("span"), { textContent: name }));
    button.addEventListener("click", () => travelTo(element));
    rail.append(button);
    return button;
  });
  const bar = document.createElement("div");
  bar.className = "chapter-progress";
  bar.setAttribute("aria-hidden", "true");

  function measure() {
    view.height = root.clientHeight;
    view.headerHeight = header.offsetHeight;
    view.limit = root.scrollHeight - innerHeight;
    view.footerTop = layoutTop(footer);
    chapters.forEach((chapter, index) => {
      chapter.top = layoutTop(chapter.element);
      chapter.start = index ? chapter.top - view.headerHeight : 0;
      chapter.end = Math.max(chapter.start, chapter.top + chapter.element.offsetHeight - view.height);
    });
  }

  function locate(scroll) {
    const dwell = view.height * DWELL;
    let index = chapters.length - 1;
    while (index > 0 && scroll < chapters[index].start - dwell) index--;
    const { start, end } = chapters[index];
    const next = chapters[index + 1];
    const drift = end > start ? HOLD_DRIFT : 0;
    state.chapter = index;
    state.closing = next ? 0 : clamp((scroll - end) / Math.max(1, view.limit - end), 0, 1);
    state.flight = next ? clamp((scroll - end - dwell) / Math.max(1, next.start - end - 2 * dwell), 0, 1) : 0;
    state.inFlight = state.flight > 0;
    state.along = state.inFlight
      ? mix(index + drift, index + 1, easeSoft(state.flight))
      : index + (end > start ? drift * clamp((scroll - start) / (end - start), 0, 1) : 0) + state.closing * 0.9;
  }
  const easeSoft = (t) => mix(t, smoothstep(0, 1, t), 0.7);

  // The scale keeps the middle of the screen still, so the text comes from the distance and goes past the camera.
  function present(chapter, shift, scale, opacity, scroll) {
    const { style } = chapter.element;
    chapter.styled = true;
    style.transformOrigin = `50% ${(scroll + view.height / 2 - chapter.top - shift).toFixed(1)}px`;
    style.transform = `translate3d(0, ${shift.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
    style.opacity = opacity.toFixed(3);
    style.pointerEvents = opacity < 0.5 ? "none" : "";
  }
  function rest(chapter) {
    if (!chapter.styled) return;
    chapter.styled = false;
    for (const property of ["transformOrigin", "transform", "opacity", "pointerEvents"]) chapter.element.style[property] = "";
  }
  function arrange(scroll) {
    const { chapter: index, flight } = state;
    const pinned = !narrow.matches;
    chapters.forEach((chapter, i) => {
      const next = chapters[index + 1];
      if (i === index && next && scroll > chapter.end) {
        const away = smoothstep(0, TEXT_LEAVES, flight);
        present(chapter, pinned ? scroll - chapter.end : 0, 1 + away * (pinned ? 0.42 : 0.08), 1 - away, scroll);
      } else if (i === index + 1 && scroll > chapters[index].end) {
        const near = smoothstep(TEXT_ARRIVES, 1, flight);
        present(chapter, pinned ? scroll - chapter.start : 0, mix(pinned ? 0.7 : 0.93, 1, near), near, scroll);
      } else if (i === index && scroll < chapter.start) {
        present(chapter, pinned ? scroll - chapter.start : 0, 1, 1, scroll);
      } else rest(chapter);
    });
    const current = index + (flight > 0.5 ? 1 : 0);
    stops.forEach((stop, i) => (i === current ? stop.setAttribute("aria-current", "step") : stop.removeAttribute("aria-current")));
    bar.style.transform = `scaleX(${clamp(scroll / Math.max(1, view.limit), 0, 1).toFixed(4)})`;
  }

  function jump(position) {
    scrollTo({ top: position, behavior: "instant" });
    written = scrollY;
  }
  function glide(to, duration) {
    target = null;
    written = scrollY;
    tween = { from: written, to: clamp(to, 0, view.limit), time: 0, duration };
  }
  function travelTo(element) {
    const chapter = chapters.find((item) => item.element === element);
    const to = chapter ? chapter.start : layoutTop(element) - view.headerHeight - 20;
    glide(to, clamp(700 + Math.abs(to - scrollY) * 0.16, 900, 2600));
    onInput();
  }
  function step(direction) {
    const current = state.chapter + (state.flight > 0.5 ? 1 : 0);
    travelTo(chapters[clamp(current + direction, 0, chapters.length - 1)].element);
  }

  // A reader who stops in mid flight is carried on to the next chapter, or back when turning round.
  function settle(now) {
    if (touching || tween || target !== null || now - lastInput < SNAP_DELAY) return;
    const arrival = chapters[state.chapter].start;
    if (written < arrival - 1) return glide(arrival, 300);
    if (!state.inFlight || state.flight >= 1) return;
    const forward = state.direction > 0 ? state.flight > 0.05 : state.flight > 0.95;
    const to = forward ? chapters[state.chapter + 1].start : chapters[state.chapter].end;
    glide(to, 500 + 900 * (forward ? 1 - state.flight : state.flight));
  }

  function update(delta, now) {
    if (Math.abs(scrollY - written) > 1.5) {
      state.direction = Math.sign(scrollY - written);
      written = scrollY;
      target = tween = null;
      lastInput = now;
    }
    if (tween) {
      tween.time += delta * 1000;
      const share = clamp(tween.time / tween.duration, 0, 1);
      state.direction = Math.sign(tween.to - tween.from) || 1;
      jump(mix(tween.from, tween.to, easeInOut(share)));
      if (share === 1) tween = null;
    } else if (target !== null) {
      const left = target - written;
      const position = Math.abs(left) < 0.6 ? target : written + left * damping(WHEEL_LAMBDA, delta);
      scrollTo({ top: position, behavior: "instant" });
      // Browsers may round the scroll position: the exact value is kept here.
      written = position;
      if (position === target) target = null;
    }
    const scroll = clamp(written, 0, view.limit);
    locate(scroll);
    arrange(scroll);
    settle(now);
    return scroll;
  }

  const blocked = () => root.hasAttribute("data-menu-open") || document.querySelector("dialog[open]");
  function onWheel(event) {
    if (!enabled || event.defaultPrevented || event.ctrlKey || event.metaKey || blocked()) return;
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || scrollsInside(event.target, event.deltaY)) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? LINE_PX : event.deltaMode === 2 ? view.height * 0.9 : 1;
    tween = null;
    lastInput = performance.now();
    state.direction = Math.sign(event.deltaY) || state.direction;
    target = clamp((target ?? written) + event.deltaY * unit, 0, view.limit);
    onInput();
  }
  function onKey(event) {
    if (!enabled || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || blocked()) return;
    if (event.target.closest("input, textarea, select, video, [role=tab], [role=region], [tabindex='0'], [contenteditable]")) return;
    const direction = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    step(direction);
  }
  function onLink(event) {
    const link = event.target.closest?.('a[href^="#"]');
    if (!enabled || !link || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const id = decodeURIComponent(link.hash.slice(1));
    const destination = id ? document.getElementById(id) : elements[0];
    if (!destination?.closest("[data-chapter]")) return;
    event.preventDefault();
    history.pushState(null, "", id ? "#" + id : location.pathname);
    dispatchEvent(new Event("chapterchange"));
    travelTo(destination);
    if (!destination.matches("a, button, input, [tabindex]")) destination.tabIndex = -1;
    destination.focus({ preventScroll: true });
  }
  const onTouch = (event) => {
    touching = event.touches.length > 0;
    if (touching) tween = null;
    lastInput = performance.now();
    onInput();
  };

  addEventListener("wheel", onWheel, { passive: false });
  addEventListener("keydown", onKey);
  document.addEventListener("click", onLink);
  for (const type of ["touchstart", "touchend", "touchcancel"]) addEventListener(type, onTouch, { passive: true });

  // Chapters are taller in 3D: the reader stays on the same line of the same chapter.
  function keepPlace(change) {
    measure();
    locate(scrollY);
    const index = state.chapter + (state.flight > 0.5 ? 1 : 0);
    const offset = index === state.chapter ? scrollY - chapters[index].start : 0;
    const fromEnd = scrollY - chapters.at(-1).end;
    change();
    measure();
    if (scrollY > 0) jump(fromEnd > 0 ? chapters.at(-1).end + fromEnd : chapters[index].start + clamp(offset, 0, chapters[index].end - chapters[index].start));
    written = scrollY;
  }

  return {
    state, view, chapters, measure, travelTo,
    get moving() { return tween !== null || target !== null; },
    enable() {
      if (enabled) return;
      enabled = true;
      keepPlace(() => root.classList.add("felt-3d"));
      header.after(rail);
      header.append(bar);
    },
    disable() {
      if (!enabled) return;
      enabled = false;
      target = tween = null;
      chapters.forEach(rest);
      keepPlace(() => root.classList.remove("felt-3d"));
      rail.remove();
      bar.remove();
    },
    update,
  };
}
