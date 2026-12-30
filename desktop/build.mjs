// Bundles the Electron main process, the sandboxed agent worker, the preload
// bridge and the renderer into dist/. The worker bundle is self-contained
// because the sandbox mounts only dist/ (as /app), never the repository.
// dist/cli carries the unbundled terminal CLI for the package's /usr/bin/bitcode.
import { build } from 'esbuild';
import { chmodSync, cpSync, existsSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { iconPng, readMark } from '../brand/icon.mjs';
import { THEME } from '../src/design-tokens.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const dist = path.join(here, 'dist');
const version = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8')).version;

// src/version.mjs reads ../package.json at import time; inline it instead.
const inlineVersion = { name: 'inline-version', setup(b) {
  b.onLoad({ filter: /src[\\/]version\.mjs$/ }, () => ({ contents: `export const VERSION = ${JSON.stringify(version)};`, loader: 'js' }));
} };
const banner = { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" };

rmSync(dist, { recursive: true, force: true });
mkdirSync(path.join(dist, 'ui'), { recursive: true });
const node = { bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'warning', plugins: [inlineVersion], banner };
await Promise.all([
  build({ ...node, entryPoints: [path.join(here, 'main.mjs')], outfile: path.join(dist, 'main.mjs'), external: ['electron', 'node-pty', '@tetherto/wdk', '@tetherto/wdk-wallet', '@kaleidorg/wdk-wallet-rln'] }),
  build({ ...node, entryPoints: [path.join(here, 'worker.mjs')], outfile: path.join(dist, 'worker.mjs') }),
  build({ bundle: true, platform: 'node', format: 'cjs', target: 'node22', entryPoints: [path.join(here, 'preload.cjs')], outfile: path.join(dist, 'preload.cjs'), external: ['electron'], logLevel: 'warning' }),
  build({ bundle: true, platform: 'browser', format: 'esm', target: 'chrome140', entryPoints: [path.join(here, 'ui/app.js')], outfile: path.join(dist, 'ui/app.js'), loader: { '.css': 'css' }, logLevel: 'warning' })
]);

cpSync(path.join(here, 'ui/index.html'), path.join(dist, 'ui/index.html'));
cpSync(path.join(here, 'ui/dictation-worklet.js'), path.join(dist, 'ui/dictation-worklet.js'));
cpSync(path.join(here, 'ui/styles.css'), path.join(dist, 'ui/styles.css'));
cpSync(path.join(here, 'ui/felt'), path.join(dist, 'ui/felt'), { recursive: true });
cpSync(path.join(here, 'node_modules/@xterm/xterm/css/xterm.css'), path.join(dist, 'ui/xterm.css'));
cpSync(path.join(repo, 'ui/sats/fonts'), path.join(dist, 'ui/fonts'), { recursive: true });
writeFileSync(path.join(dist, 'ui/icon.png'), appIcon(256));
// Electron picks tray@2x.png by itself on dense screens.
writeFileSync(path.join(dist, 'ui/tray.png'), appIcon(22));
writeFileSync(path.join(dist, 'ui/tray@2x.png'), appIcon(44));
// electron-builder installs a directory of NxN.png files as the hicolor icon theme sizes.
mkdirSync(path.join(dist, 'icons'));
for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) writeFileSync(path.join(dist, 'icons', `${size}x${size}.png`), appIcon(size));
for (const dir of ['agents', 'commands', 'sats', 'skills']) cpSync(path.join(repo, 'content', dir), path.join(dist, dir), { recursive: true });
cpSync(path.join(repo, 'src/node'), path.join(dist, 'node-resources'), { recursive: true });
cpSync(path.join(repo, 'src/workers'), path.join(dist, 'workers'), { recursive: true });
copyCli(path.join(dist, 'cli'));
console.log('desktop build → dist/');

// The CLI resolves agents, commands, Sats and its version relative to src/, so
// it ships as a tree rather than a bundle, with only its production dependencies.
function copyCli(out) {
  for (const entry of ['bitcode.mjs', 'package.json', 'LICENSE', 'src', 'content', 'ui/sats'])
    cpSync(path.join(repo, entry), path.join(out, entry), { recursive: true, filter: f => !f.endsWith('.test.mjs') });
  cpSync(path.join(repo, 'assets/sats'), path.join(out, 'assets/sats'), { recursive: true, filter: f => !f.includes(`${path.sep}sources`) });
  const copied = new Set();
  const visit = (name, from) => {
    for (let dir = from; ; dir = path.dirname(dir)) {
      const candidate = path.join(dir, 'node_modules', name);
      if (existsSync(path.join(candidate, 'package.json'))) {
        if (copied.has(candidate)) return;
        copied.add(candidate);
        cpSync(candidate, path.join(out, path.relative(repo, candidate)), { recursive: true });
        const pkg = JSON.parse(readFileSync(path.join(candidate, 'package.json'), 'utf8'));
        for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) visit(dep, candidate);
        return;
      }
      if (dir === repo) { if (!isOptional(name)) throw new Error(`CLI dependency not installed: ${name} (run npm ci in the repository)`); return; }
    }
  };
  const root = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8'));
  const optional = new Set(Object.keys(root.optionalDependencies || {}));
  const isOptional = name => optional.has(name);
  for (const dep of Object.keys({ ...root.dependencies, ...root.optionalDependencies })) visit(dep, repo);
  // Electron's binary runs the CLI as plain Node; the main process never loads it.
  mkdirSync(path.join(dist, 'bin'));
  const launcher = path.join(dist, 'bin', 'bitcode');
  // Paths are resolved from the script itself, so a renamed install directory still works.
  writeFileSync(launcher, '#!/bin/sh\n# bitcode CLI on the Node.js runtime bundled with the desktop app.\ndist=$(dirname "$(dirname "$(readlink -f "$0")")")\nELECTRON_RUN_AS_NODE=1 exec "$dist/../../../bitcode-desktop" "$dist/cli/bitcode.mjs" "$@"\n');
  chmodSync(launcher, 0o755);
}

function appIcon(size) {
  return iconPng({
    mark: readMark('mark.svg'), size, cell: Math.floor(size / 7), background: THEME.light.card, radius: size * 0.22,
    border: { color: THEME.light.hairlineStrong, width: Math.max(1, Math.round(size / 128)) },
  });
}
