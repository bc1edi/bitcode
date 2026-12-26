import { toQR } from 'toqr';

export type QrRect = { x: number; y: number; width: number; height: number };

/** Dark modules joined in rectangles: far fewer views to draw than one for each module. */
export function qrRects(text: string): { size: number; rects: QrRect[] } {
  const modules = toQR(text);
  const size = Math.sqrt(modules.length);
  const rects: QrRect[] = [];
  let above = new Map<string, QrRect>();
  for (let y = 0; y < size; y += 1) {
    const row = new Map<string, QrRect>();
    for (let x = 0; x < size; x += 1) {
      const start = x;
      while (x < size && modules[y * size + x]) x += 1;
      if (x === start) continue;
      const key = `${start}:${x}`;
      const known = above.get(key);
      if (known) known.height += 1;
      const rect = known ?? { x: start, y, width: x - start, height: 1 };
      if (!known) rects.push(rect);
      row.set(key, rect);
    }
    above = row;
  }
  return { size, rects };
}
