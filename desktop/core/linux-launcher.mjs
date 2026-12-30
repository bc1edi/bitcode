// Menu entry and bitcode:// handler of the AppImage, which has no installer to write them.
// The deb and the rpm bring their own entry: when one is installed it keeps the menu and the links.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { execArg } from './shell.mjs';

const ENTRY = 'bitcode.desktop', PACKAGE_ENTRY = 'bitcode-desktop.desktop', SCHEME = 'x-scheme-handler/bitcode';
const OWNER_LINE = 'X-bitcode-Launcher=AppImage';
const DEFAULT_DATA_DIRS = '/usr/local/share:/usr/share';

const runCommand = async (command, args) => (await promisify(execFile)(command, args, { timeout: 5000 })).stdout;
const skipped = reason => ({ status: 'skipped', reason });
const isInside = (folder, file) => { const relative = path.relative(folder, file); return relative !== '' && relative !== '..' && !relative.startsWith('../'); };
const inspect = file => lstatSync(file, { throwIfNoEntry: false });
const stringValue = text => text.replaceAll('\\', '\\\\');

export const dataHome = ({ env, home }) => (env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.join(home, '.local', 'share'));

// A program started from inside another AppImage inherits its variables, so the running binary must come from the same mount.
function runningAppImage({ env, executable }) {
  const { APPIMAGE, APPDIR } = env;
  if (![APPIMAGE, APPDIR].every(value => value && path.isAbsolute(value))) return null;
  try {
    const file = realpathSync(APPIMAGE);
    const isNix = [APPIMAGE, file].some(name => isInside('/nix/store', path.normalize(name)));
    return !isNix && statSync(file).isFile() && isInside(realpathSync(APPDIR), realpathSync(executable)) ? file : null;
  } catch { return null; }
}

// The AppImage puts its own folder in XDG_DATA_DIRS.
function hasPackageEntry({ env, data }) {
  const folders = [data, ...(env.XDG_DATA_DIRS || DEFAULT_DATA_DIRS).split(':')].filter(folder => path.isAbsolute(folder) && !isInside(env.APPDIR, folder));
  return folders.some(folder => existsSync(path.join(folder, 'applications', PACKAGE_ENTRY)));
}

export function launcherEntry({ command, icon, version }) {
  if ([command, icon, version].some(value => /[\x00-\x1f\x7f]/.test(value))) throw new Error('control character in a launcher value');
  return ['[Desktop Entry]', 'Type=Application', 'Name=bitcode', 'Comment=bitcode desktop workspace for coding and Bitcoin',
    `Exec=${execArg(command)} %u`, `TryExec=${stringValue(command)}`, `Icon=${stringValue(icon)}`, 'Terminal=false', 'StartupNotify=true',
    'StartupWMClass=bitcode-desktop', 'Categories=Development;', `MimeType=${SCHEME};`, `X-AppImage-Version=${stringValue(version)}`, OWNER_LINE, ''].join('\n');
}

function replaceAtomically(file, create) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { create(temporary); renameSync(temporary, file); } finally { rmSync(temporary, { force: true }); }
}
function updateLink(link, target) {
  // The AppImage itself may have been moved to this place: it is not replaced by a link to itself.
  if (link === target || (inspect(link)?.isSymbolicLink() && readlinkSync(link) === target)) return false;
  replaceAtomically(link, temporary => symlinkSync(target, temporary));
  return true;
}
function updateFile(file, content) {
  if (inspect(file)?.isFile() && readFileSync(file).equals(content)) return false;
  replaceAtomically(file, temporary => writeFileSync(temporary, content, { mode: 0o644 }));
  return true;
}

// Another program keeps the links it already has. The entry of a removed package no longer opens anything, so it is replaced.
async function claimScheme({ run, isPackaged }) {
  try {
    const current = (await run('xdg-mime', ['query', 'default', SCHEME])).trim();
    if (current === ENTRY) return true;
    if (current && (current !== PACKAGE_ENTRY || isPackaged)) return false;
    await run('xdg-mime', ['default', ENTRY, SCHEME]);
    return true;
  } catch { return false; }
}

async function sync({ env, home, executable, version, iconFile, run }) {
  const appImage = runningAppImage({ env, executable });
  if (!appImage) return skipped('NOT_APPIMAGE');
  const data = dataHome({ env, home }), entry = path.join(data, 'applications', ENTRY);
  const command = path.join(data, 'bitcode', 'bitcode.AppImage'), icon = path.join(data, 'bitcode', 'bitcode.png');
  const written = inspect(entry), isPackaged = hasPackageEntry({ env, data });
  if (written && !(written.isFile() && readFileSync(entry, 'utf8').split('\n').includes(OWNER_LINE))) return skipped('FOREIGN_ENTRY');
  if (!written && isPackaged) return skipped('PACKAGE_INSTALLED');
  const placed = inspect(command);
  if (placed && !placed.isSymbolicLink() && command !== appImage) return skipped('FOREIGN_FILE');
  const content = Buffer.from(launcherEntry({ command, icon, version }));
  // The entry comes last, so it never names a file that is not there yet.
  const hasNewFiles = [updateLink(command, appImage), updateFile(icon, readFileSync(iconFile))].includes(true);
  if (!updateFile(entry, content)) return { status: hasNewFiles ? 'updated' : 'unchanged' };
  return { status: 'updated', opensLinks: await claimScheme({ run, isPackaged }) };
}

// The app starts even when the launcher cannot be written.
export async function syncAppImageLauncher({ platform = process.platform, env = process.env, executable = process.execPath, run = runCommand, ...rest }) {
  if (platform !== 'linux') return skipped('NOT_LINUX');
  try { return await sync({ env, executable, run, ...rest }); }
  catch (error) { return { status: 'failed', reason: error.code || error.message }; }
}
