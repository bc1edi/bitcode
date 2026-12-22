// Brand composition for the site icons.
// Development-only: returns an HTML string that Playwright screenshots.

// Avatar: the mark alone, safe for circular crops.
export function avatarHtml({ size, tokens, logo }) {
  const dark = tokens.color.dark;
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:${size}px;height:${size}px;overflow:hidden}body{display:flex;align-items:center;justify-content:center;background:${dark.canvas}}.mark svg{height:${Math.round(size * 0.5)}px;width:auto;display:block}</style></head><body><div class="mark">${logo('mark-on-dark.svg')}</div></body></html>`;
}
