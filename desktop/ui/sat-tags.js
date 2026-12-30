// The @tags of the Sats, each in the colour of its Sat. Used in shared chats, where a tag hands over the turn.
import { satMentions } from '../../src/sats/channels.mjs';
import { h } from './dom.js';
import { SAT_META } from './marks.js';

export function withSatTags(text) {
  const parts = [];
  let at = 0;
  for (const { satId, start, end } of satMentions(text)) {
    parts.push(text.slice(at, start), h('span', { class: 'sattag', style: `--sat: ${SAT_META[satId].color}` }, text.slice(start, end)));
    at = end;
  }
  return [...parts, text.slice(at)].filter(Boolean);
}

/** A textarea cannot colour part of its text: while it has tags, a copy of the text behind it is what you read. */
export function tagField(input, { isShared }) {
  const copy = h('div', { class: 'tagcopy', 'aria-hidden': 'true' });
  const field = h('div', { class: 'tagfield' }, copy, input);
  // A long text gives the textarea a scrollbar, and with it narrower lines.
  const followScroll = () => { copy.style.width = `${input.clientWidth}px`; copy.scrollTop = input.scrollTop; };
  function paint() {
    const parts = isShared ? withSatTags(input.value) : [];
    const hasTags = parts.some(part => typeof part !== 'string');
    field.classList.toggle('tagged', hasTags);
    // The last line break of a textarea has a line of its own.
    copy.replaceChildren(...(hasTags ? [...parts, '\n'] : []));
    followScroll();
  }
  input.addEventListener('scroll', followScroll);
  new ResizeObserver(followScroll).observe(input);
  return { field, paint };
}
