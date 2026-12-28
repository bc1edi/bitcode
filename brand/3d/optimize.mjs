// Optimizes GLB 3D feltro models using @gltf-transform/cli (dedup, prune, weld, quantize, meshopt/draco).
//   node brand/3d/optimize.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../..');
const feltroDir = join(here, 'feltro');
const distDir = join(feltroDir, 'dist');
const bin = join(repo, 'node_modules/.bin/gltf-transform');

if (!existsSync(bin)) {
  console.error('Missing @gltf-transform/cli. Run: npm install -D @gltf-transform/cli');
  process.exit(1);
}

const inputs = [
  join(feltroDir, 'sats-3d.glb'),
].filter((p) => existsSync(p));

if (!inputs.length) {
  console.log('optimize:3d: no .glb files found in brand/3d/feltro/');
  process.exit(0);
}

mkdirSync(distDir, { recursive: true });

for (const input of inputs) {
  const name = input.split('/').pop();
  const output = join(distDir, name.replace(/\.glb$/i, '.opt.glb'));
  const before = statSync(input).size;
  execFileSync(
    bin,
    ['optimize', input, output, '--compress', 'meshopt', '--texture-compress', 'webp'],
    { stdio: 'inherit' },
  );
  const after = statSync(output).size;
  const pct = (((before - after) / before) * 100).toFixed(1);
  console.log(
    `optimize:3d: ${relative(repo, input)} (${(before / 1024 / 1024).toFixed(2)} MB) -> ${relative(repo, output)} (${(after / 1024 / 1024).toFixed(2)} MB, -${pct}%)`,
  );
}
