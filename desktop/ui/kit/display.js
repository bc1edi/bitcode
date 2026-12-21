// Ported from UI Stacks Kbd (MIT, see THIRD_PARTY.md): keycaps that sink while the real key is held.
import { t } from '../i18n.js';

const SYMBOL_NAME_KEYS = { '⌘': 'key_command', '⇧': 'key_shift', '⌥': 'key_option', '⌃': 'key_control', '↵': 'key_enter', '↑': 'key_up', '↓': 'key_down', '←': 'key_left', '→': 'key_right' };
const KEYCAP_LABELS_BY_EVENT_KEY = { Control: ['Ctrl', '⌃'], Meta: ['⌘'], Shift: ['Shift', '⇧'], Alt: ['Alt', '⌥'], ArrowUp: ['↑'], ArrowDown: ['↓'], ArrowLeft: ['←'], ArrowRight: ['→'], Enter: ['↵', 'Enter'], Escape: ['Esc'] };

export function kbd(h, key) {
  const symbolName = SYMBOL_NAME_KEYS[key] ? t(SYMBOL_NAME_KEYS[key]) : null;
  return h('kbd', { class: 'kkey', 'data-key': key, title: symbolName },
    symbolName ? [h('span', { 'aria-hidden': 'true' }, key), h('span', { class: 'sr-only' }, symbolName)] : key);
}

// A chord such as Ctrl + Shift + C, drawn as separate keycaps.
export const kbdCombo = (h, keys) => h('kbd', { class: 'kcombo' }, keys.map(key => kbd(h, key)));

const keycapLabelsFor = event => KEYCAP_LABELS_BY_EVENT_KEY[event.key] || [event.key.length === 1 ? event.key.toUpperCase() : event.key];

// Keycaps inside root go down while the matching physical key is held, and come back up on release or blur.
export function pressKeycapsWhileHeld(root) {
  const setPressed = (event, pressed) => {
    for (const label of keycapLabelsFor(event)) for (const keycap of root.querySelectorAll(`.kkey[data-key="${CSS.escape(label)}"]`)) keycap.classList.toggle('down', pressed);
  };
  const releaseAll = () => { for (const keycap of root.querySelectorAll('.kkey.down')) keycap.classList.remove('down'); };
  root.addEventListener('keydown', event => setPressed(event, true));
  root.addEventListener('keyup', event => setPressed(event, false));
  window.addEventListener('blur', releaseAll);
  root.addEventListener('close', () => window.removeEventListener('blur', releaseAll));
}
