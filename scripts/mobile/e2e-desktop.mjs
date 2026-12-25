// The real bitcode Desktop in Electron, with a home, a data folder and a project made for the run. What a
// person does at the computer is done here through the window.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPrivateIPv4 } from '../../desktop/core/lan-devices.mjs';
import { modulesPng } from './qr-image.mjs';

const desktopDir = fileURLToPath(new URL('../../desktop/', import.meta.url));
const VIRTUAL = /^(docker|br-|veth|virbr|tun|tap|tailscale|wg)/;

/** The private address of a real network card: the emulator reaches it through the network of this computer. */
export function lanAddress(interfaces = os.networkInterfaces()) {
  return Object.entries(interfaces).filter(([name]) => !VIRTUAL.test(name)).flatMap(([, entries]) => entries)
    .find(entry => entry.family === 'IPv4' && !entry.internal && isPrivateIPv4(entry.address))?.address;
}

async function playwright() {
  const module = process.env.BITCODE_PLAYWRIGHT_MODULE || 'playwright';
  try { return await import(module); }
  catch { throw new Error('Playwright not found: set BITCODE_PLAYWRIGHT_MODULE to the index.mjs of an installed copy'); }
}

export async function startDesktop({ work, host, port, modelURL, shot }) {
  const { _electron } = await playwright();
  const home = path.join(work, 'home'), state = path.join(work, 'bitcode'), project = path.join(work, 'progetto-di-prova');
  for (const dir of [home, path.join(state, 'desktop'), project]) mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(project, 'README.md'), '# Progetto di prova\n');
  const git = (...args) => execFileSync('git', ['-C', project, '-c', 'user.name=e2e', '-c', 'user.email=e2e@localhost', ...args]);
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'first');
  // The models that this computer really serves must not appear on the phone.
  const absent = Object.fromEntries(['ollama', 'lmstudio', 'qvac'].map(name => [name, { baseURL: 'http://127.0.0.1:9/v1' }]));
  writeFileSync(path.join(state, 'config.json'), JSON.stringify({ model: 'prova/test', providers: { ...absent, prova: { api: 'openai', baseURL: modelURL, defaultModel: 'test', local: true } } }), { mode: 0o600 });
  writeFileSync(path.join(state, 'desktop', 'settings.json'), JSON.stringify({ lang: 'it', theme: 'light', remoteMode: 'lan', model: 'prova/test', localOnly: true, notifyRuns: false, notifyApprovals: false }));
  writeFileSync(path.join(state, 'desktop', 'lan.json'), JSON.stringify({ host, port }));

  // A home of its own keeps every per-user file of Electron and of the agent away from the real ones.
  const env = {
    ...process.env, HOME: home, BITCODE_HOME: state,
    XDG_CONFIG_HOME: path.join(home, '.config'), XDG_CACHE_HOME: path.join(home, '.cache'), XDG_DATA_HOME: path.join(home, '.local/share'),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.BITCODE_MODEL;
  const errors = [];
  let app = null, page = null;

  async function launch() {
    app = await _electron.launch({
      executablePath: path.join(desktopDir, 'node_modules/electron/dist/electron'),
      args: [`--ozone-platform=${process.env.BITCODE_E2E_OZONE || 'x11'}`, desktopDir, `--user-data-dir=${path.join(work, 'electron')}`], env,
    });
    page = await app.firstWindow();
    page.setDefaultTimeout(30_000);
    page.on('pageerror', error => errors.push(error.message));
    await page.locator('.sscroll').waitFor();
  }

  const invoke = async (method, params = {}) => {
    const answer = await page.evaluate(([name, value]) => window.bitcode.invoke(name, value), [method, params]);
    if (!answer.ok) throw new Error(`${method}: ${answer.error.code} ${answer.error.message}`);
    return answer.result;
  };

  const openRemote = async () => {
    const entry = page.locator('.smore button').filter({ hasText: 'Accesso remoto' });
    if (!await entry.count()) await page.locator('button.sact').filter({ hasText: 'Altro' }).click();
    await entry.click();
    await page.locator('#phones').waitFor();
  };

  async function close() {
    if (!app) return;
    const closing = app;
    app = null;
    // Like the other smoke tests: the window only hides on close, so the process is told to leave.
    await closing.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {});
    await closing.close().catch(() => {});
  }

  await launch();
  await invoke('project.open', { path: project });
  await page.reload();
  await page.locator('.sscroll').waitFor();

  return {
    project, errors, invoke, close,
    screenshot: name => page.screenshot({ path: shot(name) }),
    restart: async () => { await close(); await launch(); },
    /** Opens the pairing dialog and returns the QR code it shows, as the image a camera would see. */
    async showPairingCode(size) {
      await openRemote();
      await page.locator('#phone-link').click();
      const svg = page.locator('.phone-qr svg');
      await svg.waitFor();
      const { side, outline } = await svg.evaluate(node => ({ side: Number(node.getAttribute('viewBox').split(' ')[2]), outline: node.querySelector('path').getAttribute('d') }));
      const dark = [...outline.matchAll(/M(\d+) (\d+)h/g)].map(([, x, y]) => [Number(x), Number(y)]);
      return modulesPng(dark, side, { ...size, modulePx: Math.floor(Math.min(size.width, size.height) * 0.4 / side) });
    },
    /** The verification number of the phone that is waiting, as the window shows it. */
    async requestedNumber() {
      const number = page.locator('.phone-number');
      await number.waitFor();
      return (await number.innerText()).replace(/\D/g, '');
    },
    async confirmPhone() {
      await page.locator('dialog').getByRole('button', { name: 'Conferma', exact: true }).click();
      await page.locator('.phone-number').waitFor({ state: 'detached' });
    },
    async phones() { return invoke('phones.list'); },
    async revoke(name) {
      await openRemote();
      await page.getByRole('button', { name: `Revoca ${name}` }).click();
      await page.locator('dialog').getByRole('button', { name: 'Revoca', exact: true }).click();
    },
    /** Waits for the approval card of a chat and accepts it, as the person at the computer would. */
    async approve(chatName) {
      await page.locator('.trow .tname').filter({ hasText: chatName }).first().click({ position: { x: 4, y: 4 } });
      const button = page.getByRole('button', { name: 'Approva una volta' });
      await button.waitFor();
      await this.screenshot('desktop-approval');
      await button.click();
    },
    /** The switch of the Remote access page, through the same request the window makes. */
    setLan: on => invoke('settings.set', { key: 'remoteMode', value: on ? 'lan' : 'off' }),
  };
}
