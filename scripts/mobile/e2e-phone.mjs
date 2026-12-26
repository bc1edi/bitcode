// The release APK on an Android emulator that this run starts and stops. The camera of the emulator shows a
// picture file, so the app reads the pairing code with its own scanner and no test hook enters the build.
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export const APP_ID = 'io.github.bc1edi.bitcode';
/** The frame the emulator takes from the picture file, and where on it the scanner of the app looks. */
export const CAMERA = { width: 1280, height: 960, centreX: 360, centreY: 480 };

const run = promisify(execFile);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const sdk = process.env.ANDROID_HOME || path.join(process.env.HOME, 'Android/Sdk');
const ADB = path.join(sdk, 'platform-tools/adb');
const EMULATOR = path.join(sdk, 'emulator/emulator');

const isFree = port => new Promise(resolve => {
  const server = createServer().once('error', () => resolve(false)).listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
});

async function freeEmulatorPort() {
  for (let port = 5600; port < 5680; port += 2) if (await isFree(port) && await isFree(port + 1)) return port;
  throw new Error('No free emulator port');
}

const SCREEN_JAR = '/data/local/tmp/bitcode-e2e-screen.jar';
const newest = dir => path.join(dir, readdirSync(dir).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1));

/** Compiles E2eScreen.java into a jar the emulator can run. */
async function buildScreenReader(dir) {
  const platform = path.join(newest(path.join(sdk, 'platforms')), 'android.jar');
  const source = fileURLToPath(new URL('E2eScreen.java', import.meta.url));
  mkdirSync(dir, { recursive: true });
  await run('javac', ['--release', '17', '-cp', platform, '-d', dir, source]);
  const jar = path.join(dir, 'screen.jar');
  await run(path.join(newest(path.join(sdk, 'build-tools')), 'd8'), ['--lib', platform, '--output', jar, path.join(dir, 'E2eScreen.class')]);
  return jar;
}

const unescape = text => text.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

function parseNodes(xml) {
  return [...xml.matchAll(/<node ([^>]*?)\/?>/g)].map(([, attributes]) => {
    const node = Object.fromEntries([...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, unescape(value)]));
    const [x1, y1, x2, y2] = node.bounds.match(/\d+/g).map(Number);
    return { text: node.text, label: node['content-desc'], type: node.class, enabled: node.enabled === 'true', x: (x1 + x2) >> 1, y: (y1 + y2) >> 1 };
  });
}

const matches = (node, wanted) => [node.text, node.label].some(value => value && (wanted instanceof RegExp ? wanted.test(value) : value === wanted));

export async function startPhone({ avd, camera, logFile }) {
  const screenJar = await buildScreenReader(path.join(path.dirname(logFile), 'screen'));
  const port = await freeEmulatorPort();
  const serial = `emulator-${port}`;
  const log = openSync(logFile, 'a');
  // -read-only keeps the AVD as it was: whatever the run installs is gone when the emulator stops.
  const child = spawn(EMULATOR, ['-avd', avd, '-port', String(port), '-read-only', '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot', '-no-metrics',
    '-gpu', 'swiftshader_indirect', '-memory', '4096', ...(camera ? ['-camera-back', `imagefile:${camera}`] : [])], { stdio: ['ignore', log, log] });

  const adb = async (args, options = {}) => (await run(ADB, ['-s', serial, ...args], { maxBuffer: 32 * 1024 * 1024, timeout: 120_000, ...options })).stdout;
  const shell = command => adb(['shell', command]);
  const assertRunning = () => { if (child.exitCode !== null) throw new Error(`The emulator stopped, see ${logFile}`); };

  async function stop() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
    await exited;
    clearTimeout(timer);
  }

  async function boot() {
    const deadline = Date.now() + 300_000;
    while (Date.now() < deadline) {
      assertRunning();
      try { if ((await shell('getprop sys.boot_completed')).trim() === '1') return; } catch { /* not listening yet */ }
      await sleep(2000);
    }
    throw new Error('The emulator did not finish booting');
  }

  /** The nodes on screen, or none while a window is being replaced. */
  async function nodes() {
    assertRunning();
    const output = await adb(['exec-out', `CLASSPATH=${SCREEN_JAR}:/system/framework/uiautomator.jar app_process / E2eScreen`]);
    return output.includes('</hierarchy>') ? parseNodes(output) : [];
  }

  async function waitFor(wanted, { timeout = 45_000 } = {}) {
    const deadline = Date.now() + timeout;
    let seen = [];
    do {
      seen = await nodes();
      const node = seen.find(candidate => matches(candidate, wanted));
      if (node) return node;
      await sleep(300);
    } while (Date.now() < deadline);
    throw new Error(`Not on the phone: ${wanted}. On screen: ${JSON.stringify(seen.flatMap(node => [node.text, node.label]).filter(Boolean))}`);
  }

  async function tapAt({ x, y }) { await shell(`input tap ${x} ${y}`); }

  return {
    serial, stop, nodes, waitFor, shell, tapAt,
    has: async wanted => (await nodes()).some(node => matches(node, wanted)),
    async tap(wanted, options) {
      let node = await waitFor(wanted, options);
      for (let attempt = 0; !node.enabled && attempt < 20; attempt++) node = await waitFor(wanted, options);
      await tapAt(node);
    },
    /** Types plain words into a field. */
    async type(field, words) {
      if (!/^[\w ]+$/.test(words)) throw new Error('Only letters, digits and spaces can be typed');
      await tapAt(await waitFor(field));
      await shell(`input text '${words.replaceAll(' ', '%s')}'`);
    },
    /** Replaces what is in a field. */
    async fill(node, words) {
      if (!/^[\w ]+$/.test(words)) throw new Error('Only letters, digits and spaces can be typed');
      await tapAt(node);
      await shell(`input keyevent KEYCODE_MOVE_END; input keyevent ${Array(20).fill('KEYCODE_DEL').join(' ')}; input text '${words.replaceAll(' ', '%s')}'`);
    },
    async back() {
      await shell('input keyevent KEYCODE_BACK');
      await sleep(500);
    },
    async hideKeyboard() {
      if ((await shell('dumpsys input_method')).includes('mInputShown=true')) await this.back();
    },
    async screenshot(file) {
      writeFileSync(file, await adb(['exec-out', 'screencap', '-p'], { encoding: 'buffer' }));
    },
    async prepare(apk, { pin } = {}) {
      await boot();
      if (pin) await shell(`locksettings set-pin ${pin}`);
      await adb(['push', screenJar, SCREEN_JAR]);
      if (!existsSync(apk)) throw new Error(`No APK at ${apk}`);
      await adb(['uninstall', APP_ID]).catch(() => {});
      await adb(['install', apk]);
      // Granted ahead, so that no system dialog covers the app while the run reads the screen.
      for (const permission of ['CAMERA', 'POST_NOTIFICATIONS']) await shell(`pm grant ${APP_ID} android.permission.${permission}`);
      await shell(`cmd locale set-app-locales ${APP_ID} --locales it-IT`);
      for (const scale of ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale']) await shell(`settings put global ${scale} 0`);
      // Screenshots and dumps need the screen awake and unlocked.
      await shell('svc power stayon true');
      await shell('input keyevent KEYCODE_WAKEUP');
      await shell('wm dismiss-keyguard');
      if (pin) await this.enterPin(pin);
      await adb(['logcat', '-c']);
      await this.launch();
    },
    launch: () => shell(`monkey -p ${APP_ID} -c android.intent.category.LAUNCHER 1`),
    /** The prompt of the system belongs to another app and takes a moment to accept digits. */
    async enterPin(pin) {
      await waitFor('5');
      await sleep(500);
      await shell(`input text ${pin}; input keyevent KEYCODE_ENTER`);
      await sleep(1000);
    },
    saveLog: async file => writeFileSync(file, await adb(['logcat', '-d', '-t', '3000'])),
  };
}
