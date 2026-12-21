// Ported from UI Stacks Kbd (MIT, see THIRD_PARTY.md): keycaps that sink while the real key is held.
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { copyButton } from './actions.js';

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

// ---- Ported from UI Stacks Code block (MIT, see THIRD_PARTY.md): a framed panel with a line-number gutter,
// highlighted lines marked by a 2px bar, a copy button in the header and a soft fade where long lines run out.
// The tokenizer and language tabs are not ported: nothing here shows multi-language snippets.

const DIFF_META = /^(diff |index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode)/;
const HUNK_START = /^@@ -(\d+)(?:,\d+)? \+(\d+)/;
const ZERO_WIDTH_SPACE = '\u{200b}';

// A unified diff as rows: each changed or context line carries its line number (old side for removals).
export function diffRows(text) {
  let oldLine = 0, newLine = 0, inHunk = false;
  return text.split('\n').map(line => {
    const hunk = line.match(HUNK_START);
    if (hunk) { oldLine = Number(hunk[1]); newLine = Number(hunk[2]); inHunk = true; return { text: line, mark: 'hunk' }; }
    if (DIFF_META.test(line)) { inHunk = false; return { text: line, mark: 'meta' }; }
    if (!inHunk) return { text: line, mark: line ? 'meta' : null };
    if (line.startsWith('+')) return { text: line, mark: 'add', number: newLine++ };
    if (line.startsWith('-')) return { text: line, mark: 'del', number: oldLine++ };
    if (line.startsWith('\\')) return { text: line, mark: 'meta' };
    oldLine++;
    return { text: line, number: newLine++ };
  });
}

const plainRows = code => code.replace(/\n$/, '').split('\n').map((text, index) => ({ text, number: index + 1 }));

function fadeWhereLinesRunOut(panel) {
  const update = () => panel.classList.toggle('kcode-fade', panel.scrollWidth - panel.clientWidth - panel.scrollLeft > 1);
  panel.addEventListener('scroll', update, { passive: true });
  const observer = new ResizeObserver(() => { if (!panel.isConnected) return observer.disconnect(); update(); });
  observer.observe(panel);
}

// rows: [{ text, number?, mark?: 'add' | 'del' | 'hunk' | 'meta' }]. The gutter is at least two digits wide.
export function codePanel(h, { rows, lineNumbers = true, wrap = false, label, maxHeight, className = '' }) {
  const gutterDigits = Math.max(2, ...rows.map(row => String(row.number ?? '').length));
  const panel = h('pre', {
    class: `kcode-panel mono${wrap ? ' wrap' : ''}${lineNumbers ? '' : ' bare'}${className ? ` ${className}` : ''}`, tabindex: '0', 'aria-label': label,
    style: `--gutter: ${gutterDigits}ch${maxHeight ? `; max-height: ${maxHeight}px` : ''}`
  }, h('code', {}, rows.map(row => h('span', { class: `kline${row.mark ? ` ${row.mark}` : ''}` },
    lineNumbers ? h('span', { class: 'kgutter', 'aria-hidden': 'true' }, row.number ?? '') : null,
    h('span', { class: 'ktext' }, row.mark === 'add' || row.mark === 'del' ? [h('span', { class: 'ksign' }, row.text[0]), row.text.slice(1)] : row.text || ZERO_WIDTH_SPACE)))));
  if (!wrap) fadeWhereLinesRunOut(panel);
  return panel;
}

// A framed code panel with its title and a copy button; onCopy(text, button) does the copying.
export function codeBlock(h, { title, code, rows = plainRows(code), lineNumbers, wrap, maxHeight, onCopy }) {
  return h('div', { class: 'kcodeblock' },
    h('div', { class: 'kcode-head' }, title ? h('span', { class: 'kcode-title mono', title }, title) : null,
      copyButton(h, { label: t('copyL'), copiedLabel: t('copiedText'), className: 'kcode-copy', onCopy: button => onCopy(code, button) })),
    codePanel(h, { rows, lineNumbers, wrap, maxHeight, label: title ? `${title} · ${t('codeL')}` : t('codeL') }));
}

export const diffBlock = (h, { title, text, maxHeight, onCopy }) => codeBlock(h, { title, code: text, rows: diffRows(text), maxHeight, onCopy });

// ---- Ported from UI Stacks Timeline (MIT, see THIRD_PARTY.md): events on a 1px rail, an icon in a small
// circle per event, runs of the same day under one day pill. The Show more fold is not ported (unused).
// events: [{ id, title, time?, dateTime?, day?, icon?, tone?: 'neutral' | 'warning', body?, attachments?: [{ name, icon?, tone? }] }]

function groupByDay(events) {
  const groups = [];
  for (const event of events) {
    const last = groups.at(-1);
    if (last && last.day === event.day) last.events.push(event); else groups.push({ day: event.day, events: [event] });
  }
  return groups;
}

export function timeline(h, { label, events }) {
  const lastId = events.at(-1)?.id;
  return h('div', { class: 'ktimeline', role: 'region', 'aria-label': label }, groupByDay(events).map(group => h('section', {},
    group.day ? h('h3', { class: 'ktl-day' }, h('span', {}, group.day)) : null,
    h('ol', { class: 'ktl-list' }, group.events.map(event => h('li', { class: `ktl-event${event.id === lastId ? ' last' : ''}` },
      h('span', { class: `ktl-dot ${event.tone || 'neutral'}`, 'aria-hidden': 'true' }, event.icon ? icon(event.icon, { size: 14 }) : h('span', { class: 'ktl-pip' })),
      h('div', { class: 'ktl-content' },
        h('div', { class: 'ktl-row' }, h('p', { class: 'ktl-title' }, event.title), event.time ? h('time', { class: 'ktl-time num', datetime: event.dateTime }, event.time) : null),
        event.attachments?.length ? h('div', { class: 'ktl-chips' }, event.attachments.map(attachment => h('span', { class: `ktl-chip${attachment.tone ? ` ${attachment.tone}` : ''}` },
          attachment.icon ? icon(attachment.icon, { size: 14 }) : null, h('span', { class: 'mono' }, attachment.name)))) : null,
        event.body ? h('div', { class: 'ktl-body' }, event.body) : null)))))));
}
