// The eyes of the felt Sats, drawn over a body without a face. Same coordinates as desktop/ui/marks.js:
// bodies are 100x104, centred on 50,52. desktop/ui/styles.css has the same expressions as CSS states.
export const FACE_VIEW = { width: 100, height: 104 };
const INK = "#0b0e11";
const EYES = [{ x: 37, side: -1 }, { x: 63, side: 1 }];

const OPEN = `<rect x="-6" y="-11" width="12" height="22" rx="6" fill="${INK}"/><ellipse cy="-7" rx="2.2" ry="1.4" fill="#fff" opacity=".8"/>`;
const SQUINT = `<rect x="-7" y="-4" width="14" height="11" rx="5.5" fill="${INK}"/><ellipse cy="-1.8" rx="2.2" ry="1" fill="#fff" opacity=".8"/>`;
const SMILE = `<path d="M-8 4Q0 -9 8 4" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>`;

const DRAWN = { working: SQUINT, happy: SMILE };
const MOVED = {
  idle: () => "",
  focus: () => "translate(4 -6)",
  ask: side => (side < 0 ? "scale(1.12 1.18)" : "scale(1 .72)"),
  concerned: side => `rotate(${side * -18}) scale(1 .8)`,
};

export function eyesSvg(pose, width) {
  const eyes = EYES.map(({ x, side }) => {
    const eye = DRAWN[pose] ?? `<g transform="${MOVED[pose](side)}">${OPEN}</g>`;
    return `<g transform="translate(${x} 50)">${eye}</g>`;
  }).join("");
  const height = Math.round((width * FACE_VIEW.height) / FACE_VIEW.width);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${FACE_VIEW.width} ${FACE_VIEW.height}" width="${width}" height="${height}">${eyes}</svg>`);
}
