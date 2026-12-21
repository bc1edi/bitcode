// Resizable sidebar and right panel: dragged widths, clamps to the window and persistence in the settings.
import { errorText, t } from './i18n.js';
import { $, api, h, toast } from './dom.js';
import { setSplitterValue, splitter } from './kit/layout.js';
import { toggleSidebar } from './sidebar.js';
import { S } from './state.js';

export const SIDEBAR_WIDTH = { fallback: 268, min: 200, max: 420, collapseBelow: 140 };
export const PANEL_WIDTH = { min: 320, max: 1200 };
export const CHAT_MIN_WIDTH = 420;
const SETTING_KEY = { side: 'sideWidth', panel: 'panelWidth' };
const RESET_EASE_MS = 260;
const KEYBOARD_SAVE_DELAY_MS = 500;
const drawerWindow = matchMedia('(max-width: 767px)');

const draggedWidth = { side: null, panel: null };
const keptWidth = {};
const storedWidth = pane => (pane in keptWidth ? keptWidth[pane] : S.settings?.[SETTING_KEY[pane]] ?? null);
const keyboardSaveTimers = {};
let handles = null;

const clamp = (value, { min, max }) => Math.round(Math.min(Math.max(value, min), max));
const defaultPanelWidth = windowWidth => clamp(windowWidth * 0.44, { min: 380, max: 680 });

function measureLayout() {
  const app = $('app'), windowWidth = app.clientWidth || innerWidth;
  const panelOpen = app.classList.contains('panel-open'), sideShown = !app.classList.contains('side-hidden');
  const roomForSide = windowWidth - CHAT_MIN_WIDTH - (panelOpen ? PANEL_WIDTH.min : 0);
  const squeezed = panelOpen && sideShown && roomForSide < SIDEBAR_WIDTH.min;
  const sideBounds = { min: SIDEBAR_WIDTH.min, max: Math.max(SIDEBAR_WIDTH.min, Math.min(SIDEBAR_WIDTH.max, roomForSide)) };
  const side = clamp(draggedWidth.side ?? storedWidth('side') ?? SIDEBAR_WIDTH.fallback, sideBounds);
  const sideTaken = sideShown && !squeezed ? side : 0;
  const panelBounds = { min: PANEL_WIDTH.min, max: Math.max(PANEL_WIDTH.min, Math.min(PANEL_WIDTH.max, windowWidth - sideTaken - CHAT_MIN_WIDTH)) };
  const panel = clamp(draggedWidth.panel ?? storedWidth('panel') ?? defaultPanelWidth(windowWidth), panelBounds);
  return { side, sideBounds, sideShown, squeezed, panel, panelBounds, panelOpen };
}

export function applyLayout() {
  const app = $('app'); if (!handles || !app?.dataset.ready) return;
  const resizable = !S.mini && !drawerWindow.matches, layout = measureLayout();
  app.style.setProperty('--side', `${layout.side}px`);
  app.style.setProperty('--panel', `${layout.panel}px`);
  app.classList.toggle('side-squeezed', resizable && layout.squeezed);
  app.classList.toggle('side-collapse-preview', draggedWidth.side != null && draggedWidth.side < SIDEBAR_WIDTH.collapseBelow);
  handles.side.hidden = !resizable || !layout.sideShown || layout.squeezed;
  handles.panel.hidden = !resizable || !layout.panelOpen;
  for (const [handle, label] of [[handles.side, t('resizeSidebar')], [handles.panel, t('resizePanel')]]) { handle.setAttribute('aria-label', label); handle.title = t('resizeHint'); }
  setSplitterValue(handles.side, { width: layout.side, ...layout.sideBounds });
  setSplitterValue(handles.panel, { width: layout.panel, ...layout.panelBounds });
}

async function saveWidth(pane) {
  const key = SETTING_KEY[pane];
  try { S.settings = await api('settings.set', { key, value: keptWidth[pane] }); } catch (error) { toast(errorText(error), true); }
}
function keepWidth(pane, width, { source }) {
  draggedWidth[pane] = null;
  if (pane === 'side' && source === 'pointer' && width < SIDEBAR_WIDTH.collapseBelow) {
    applyLayout();
    if (!S.sideHidden) toggleSidebar();
    return;
  }
  keptWidth[pane] = clamp(width, measureLayout()[`${pane}Bounds`]);
  applyLayout();
  clearTimeout(keyboardSaveTimers[pane]);
  if (source === 'keyboard') keyboardSaveTimers[pane] = setTimeout(() => saveWidth(pane), KEYBOARD_SAVE_DELAY_MS);
  else saveWidth(pane);
}
function resetWidth(pane) {
  const app = $('app');
  draggedWidth[pane] = null;
  keptWidth[pane] = null;
  clearTimeout(keyboardSaveTimers[pane]);
  app.classList.add('layout-easing');
  setTimeout(() => app.classList.remove('layout-easing'), RESET_EASE_MS);
  applyLayout();
  saveWidth(pane);
}
const previewWidth = pane => width => { draggedWidth[pane] = width; applyLayout(); };

export function layoutHandles() {
  const handleFor = (pane, controls, grows) => splitter(h, {
    label: t(pane === 'side' ? 'resizeSidebar' : 'resizePanel'), hint: t('resizeHint'), controls, grows, className: pane,
    getWidth: () => measureLayout()[pane], getBounds: () => measureLayout()[`${pane}Bounds`],
    onPreview: previewWidth(pane), onCommit: (width, options) => keepWidth(pane, width, options), onReset: () => resetWidth(pane)
  });
  handles = { side: handleFor('side', 'sidebar', 'right'), panel: handleFor('panel', 'panel', 'left') };
  return [handles.side, handles.panel];
}

let resizeFrame = 0;
addEventListener('resize', () => { resizeFrame ||= requestAnimationFrame(() => { resizeFrame = 0; applyLayout(); }); });
