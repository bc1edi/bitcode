// Development-only: cuts the link preview out of the brand cover, which stays out of git (brand/social).
//   node site/scripts/render-og.mjs <cover picture>
// Needs ffmpeg. Both languages share the picture, since it carries no text besides the logo.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cover = process.argv[2];
if (!cover) throw new Error('Usage: node site/scripts/render-og.mjs <cover picture>');

// 1200x630 around the logo and the four Sats of the 3456x1152 cover.
const CROP = 'crop=2194:1152:631:0,scale=1200:630:flags=lanczos';
for (const name of ['og-image.jpg', 'og-image-it.jpg']) {
  const out = fileURLToPath(new URL(`../public/assets/${name}`, import.meta.url));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', cover, '-vf', CROP, '-map_metadata', '-1', '-q:v', '3', out]);
  console.log(out);
}
