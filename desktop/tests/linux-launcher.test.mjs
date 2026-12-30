// The launcher of the AppImage, always in a temporary home and with a fake xdg-mime.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launcherEntry, syncAppImageLauncher } from '../core/linux-launcher.mjs';

function computer({ handler = '', folder = 'home' } = {}) {
  const base = mkdtempSync(path.join(tmpdir(), 'bitcode-launcher-')), home = path.join(base, folder), mount = path.join(base, 'mount'), system = path.join(base, 'system');
  for (const directory of [home, mount, path.join(system, 'applications')]) mkdirSync(directory, { recursive: true });
  const at = name => path.join(base, name), executable = path.join(mount, 'bitcode-desktop'), iconFile = path.join(mount, 'icon.png');
  writeFileSync(executable, ''); writeFileSync(iconFile, 'icon'); writeFileSync(at('bitcode-1.AppImage'), 'one'); writeFileSync(at('bitcode-2.AppImage'), 'two');
  const calls = [], state = { handler };
  const run = async (command, args) => { calls.push([command, ...args]); if (args[0] === 'default') state.handler = args[1]; return `${state.handler}\n`; };
  const env = { APPIMAGE: at('bitcode-1.AppImage'), APPDIR: mount, XDG_DATA_DIRS: `${mount}/usr/share:${system}` };
  const data = path.join(home, '.local', 'share');
  const sync = (change = {}) => syncAppImageLauncher({ platform: 'linux', env, home, executable, version: '1.5.0', iconFile, run, ...change });
  const addPackage = () => writeFileSync(path.join(system, 'applications', 'bitcode-desktop.desktop'), '');
  return { base, at, home, mount, env, data, run, calls, state, sync, addPackage, link: path.join(data, 'bitcode', 'bitcode.AppImage'), icon: path.join(data, 'bitcode', 'bitcode.png'), entry: path.join(data, 'applications', 'bitcode.desktop') };
}
const files = folder => (existsSync(folder) ? readdirSync(folder, { recursive: true }).sort() : []);

test('the first start writes the link, the icon and the entry, and the next one changes nothing', async () => {
  const pc = computer();
  assert.deepEqual(await pc.sync(), { status: 'updated', opensLinks: true });
  assert.equal(readlinkSync(pc.link), pc.at('bitcode-1.AppImage'));
  assert.equal(readFileSync(pc.icon, 'utf8'), 'icon');
  const entry = readFileSync(pc.entry, 'utf8');
  assert.match(entry, new RegExp(`^Exec=${pc.link} %u$`, 'm'));
  assert.match(entry, new RegExp(`^Icon=${pc.icon}$`, 'm'));
  assert.match(entry, /^MimeType=x-scheme-handler\/bitcode;$/m);
  assert.deepEqual(files(pc.data), ['applications', 'applications/bitcode.desktop', 'bitcode', 'bitcode/bitcode.AppImage', 'bitcode/bitcode.png']);
  const inode = statSync(pc.entry).ino, calls = pc.calls.length;
  assert.deepEqual(await pc.sync(), { status: 'unchanged' });
  assert.equal(statSync(pc.entry).ino, inode);
  assert.equal(pc.calls.length, calls);
});

test('a newer AppImage takes the place of the old one, even when the old file is gone', async () => {
  const pc = computer();
  await pc.sync();
  renameSync(pc.at('bitcode-1.AppImage'), pc.at('gone'));
  assert.deepEqual(await pc.sync({ env: { ...pc.env, APPIMAGE: pc.at('bitcode-2.AppImage') }, version: '1.6.0' }), { status: 'updated', opensLinks: true });
  assert.equal(readlinkSync(pc.link), pc.at('bitcode-2.AppImage'));
  assert.match(readFileSync(pc.entry, 'utf8'), /^X-AppImage-Version=1\.6\.0$/m);
});

test('a start through the link, or with the AppImage moved into its place, never makes a link to itself', async () => {
  const pc = computer();
  await pc.sync();
  assert.deepEqual(await pc.sync({ env: { ...pc.env, APPIMAGE: pc.link } }), { status: 'unchanged' });
  assert.equal(readlinkSync(pc.link), pc.at('bitcode-1.AppImage'));
  const moved = computer();
  mkdirSync(path.dirname(moved.link), { recursive: true });
  renameSync(moved.at('bitcode-1.AppImage'), moved.link);
  assert.equal((await moved.sync({ env: { ...moved.env, APPIMAGE: moved.link } })).status, 'updated');
  assert.equal(readFileSync(moved.link, 'utf8'), 'one');
});

test('nothing is written unless this program runs from an AppImage', async () => {
  const pc = computer(), other = path.join(pc.base, 'installed');
  writeFileSync(other, '');
  symlinkSync('/nix/store/missing.AppImage', pc.at('nix'));
  const cases = [{ platform: 'darwin' }, { env: { ...pc.env, APPIMAGE: undefined } }, { env: { ...pc.env, APPIMAGE: 'bitcode-1.AppImage' } }, { env: { ...pc.env, APPIMAGE: pc.base } }, { env: { ...pc.env, APPIMAGE: pc.at('missing') } },
    { env: { ...pc.env, APPIMAGE: '/nix/store/abc-bitcode/bitcode.AppImage' } }, { env: { ...pc.env, APPIMAGE: pc.at('nix') } }, { env: { ...pc.env, APPDIR: undefined } }, { executable: other }];
  for (const change of cases) assert.equal((await pc.sync(change)).status, 'skipped', JSON.stringify(change));
  assert.deepEqual(files(pc.home), []);
  assert.deepEqual(pc.calls, []);
});

test('files that bitcode did not write are left alone', async () => {
  const pc = computer();
  mkdirSync(path.dirname(pc.entry), { recursive: true });
  writeFileSync(pc.entry, '[Desktop Entry]\nName=mine\n');
  assert.deepEqual(await pc.sync(), { status: 'skipped', reason: 'FOREIGN_ENTRY' });
  assert.equal(readFileSync(pc.entry, 'utf8'), '[Desktop Entry]\nName=mine\n');
  assert.equal(existsSync(pc.link), false);
  const linked = computer();
  mkdirSync(path.dirname(linked.entry), { recursive: true });
  symlinkSync(linked.at('gone'), linked.entry);
  assert.equal((await linked.sync()).reason, 'FOREIGN_ENTRY');
  assert.equal(lstatSync(linked.entry).isSymbolicLink(), true);
  const placed = computer();
  mkdirSync(path.dirname(placed.link), { recursive: true });
  writeFileSync(placed.link, 'mine');
  assert.deepEqual(await placed.sync(), { status: 'skipped', reason: 'FOREIGN_FILE' });
  assert.equal(readFileSync(placed.link, 'utf8'), 'mine');
});

test('an installed package keeps the menu and the links; an entry written before it stays up to date', async () => {
  const pc = computer();
  pc.addPackage();
  assert.deepEqual(await pc.sync(), { status: 'skipped', reason: 'PACKAGE_INSTALLED' });
  assert.deepEqual(files(pc.home), []);
  const earlier = computer();
  await earlier.sync();
  earlier.addPackage(); earlier.state.handler = 'bitcode-desktop.desktop';
  assert.deepEqual(await earlier.sync({ version: '1.6.0' }), { status: 'updated', opensLinks: false });
  assert.equal(earlier.state.handler, 'bitcode-desktop.desktop');
});

test('links move to the AppImage only when nobody opens them any more', async () => {
  const other = computer({ handler: 'someone-else.desktop' });
  assert.equal((await other.sync()).opensLinks, false);
  assert.equal(other.state.handler, 'someone-else.desktop');
  const removed = computer({ handler: 'bitcode-desktop.desktop' });
  assert.equal((await removed.sync()).opensLinks, true);
  assert.equal(removed.state.handler, 'bitcode.desktop');
  const missing = computer();
  assert.deepEqual(await missing.sync({ run: async () => { throw new Error('ENOENT'); } }), { status: 'updated', opensLinks: false });
});

test('XDG_DATA_HOME is respected, and a home that cannot be written does not throw', async () => {
  const pc = computer(), custom = path.join(pc.base, 'data');
  await pc.sync({ env: { ...pc.env, XDG_DATA_HOME: custom } });
  assert.ok(existsSync(path.join(custom, 'applications', 'bitcode.desktop')));
  assert.deepEqual(files(pc.home), []);
  assert.equal((await pc.sync({ home: pc.at('bitcode-1.AppImage') })).status, 'failed');
  assert.deepEqual(files(pc.home), []);
});

test('unusual characters in the path are escaped for each key, and control characters are refused', async t => {
  const command = '/home/My "Apps"/100%/a\\b$c`d/bitcode.AppImage';
  const entry = launcherEntry({ command, icon: '/a\\b/icon.png', version: '1.5.0' });
  assert.ok(entry.includes(String.raw`Exec="/home/My \\"Apps\\"/100%%/a\\\\b\\$c\\`+'`'+String.raw`d/bitcode.AppImage" %u`));
  assert.ok(entry.includes(String.raw`TryExec=/home/My "Apps"/100%/a\\b$c`+'`d/bitcode.AppImage'));
  assert.ok(entry.includes(String.raw`Icon=/a\\b/icon.png`));
  for (const icon of ['/a\nExec=evil', '/a\0']) assert.throws(() => launcherEntry({ command, icon, version: '1' }), /control character/);
  const pc = computer({ folder: 'My "home" $x 100%' });
  assert.equal((await pc.sync()).status, 'updated');
  try { execFileSync('desktop-file-validate', ['--version']); } catch (error) { if (error.code === 'ENOENT') return t.diagnostic('desktop-file-validate is not installed'); }
  assert.equal(execFileSync('desktop-file-validate', [pc.entry], { encoding: 'utf8' }).trim(), '');
});
