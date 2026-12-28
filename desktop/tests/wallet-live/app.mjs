// Opens the real Electron app on throwaway folders and drives the Wallet page as a person would.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROXY } from './regtest.mjs';

const desktop = fileURLToPath(new URL('../../', import.meta.url));
const { _electron } = await import(process.env.BITCODE_PLAYWRIGHT_MODULE || 'playwright');

export function prepareHome(temp, { nodeUrl, kaleidoMcp, lang = 'it' }) {
  const home = path.join(temp, 'home'), state = path.join(temp, 'state');
  for (const dir of [home, path.join(state, 'desktop')]) mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(state, 'config.json'), JSON.stringify({ mcp: { kaleido: { command: kaleidoMcp, timeoutMs: 60_000, env: { HOME: home, RLN_NODE_URL: nodeUrl, RGB_PROXY_ENDPOINT: PROXY } } } }));
  writeFileSync(path.join(state, 'desktop/settings.json'), JSON.stringify({ lang }));
  return { temp, home, state };
}

const financeFile = state => path.join(state, 'finance/state.json');
export const readProposals = ({ state }) => JSON.parse(readFileSync(financeFile(state), 'utf8')).proposals;
/** Makes a payment look older, for the actions that open only after a while. */
export function ageProposal({ state }, id, ms) {
  const saved = JSON.parse(readFileSync(financeFile(state), 'utf8')), proposal = saved.proposals.find(p => p.id === id);
  proposal.sendStartedAt = new Date(Date.parse(proposal.sendStartedAt) - ms).toISOString();
  writeFileSync(financeFile(state), JSON.stringify(saved));
}
/** Points the open app to another node, as an edit of the configuration would. */
export function useNode({ state }, nodeUrl) {
  const file = path.join(state, 'config.json'), config = JSON.parse(readFileSync(file, 'utf8'));
  config.mcp.kaleido.env.RLN_NODE_URL = nodeUrl;
  writeFileSync(file, JSON.stringify(config));
}

export async function openApp({ temp, home, state }, { eur = 90_000 } = {}) {
  const env = { ...process.env, HOME: home, BITCODE_HOME: state, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_CACHE_HOME: path.join(home, '.cache'), DBUS_SESSION_BUS_ADDRESS: 'disabled:',
    // Chromium keeps a socket here and refuses a long path.
    TMPDIR: process.env.XDG_RUNTIME_DIR || '/tmp', BITCODE_SMOKE_EUR: String(eur) };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ executablePath: path.join(desktop, 'node_modules/electron/dist/electron'), env,
    args: ['-r', fileURLToPath(new URL('price-hook.cjs', import.meta.url)), desktop, `--user-data-dir=${path.join(temp, 'electron')}`] });
  const page = await app.firstWindow(), errors = [];
  page.setDefaultTimeout(30_000);
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('#sidebar').waitFor();
  const text = selector => page.locator(selector).first().innerText();
  const wallet = {
    page, errors, text,
    async home() { await page.getByRole('button', { name: 'Wallet', exact: true }).click(); await page.locator('[data-place="wallet:home"]').waitFor(); },
    async refresh() { await wallet.home(); await page.locator('#w-refresh[aria-busy="true"]').waitFor({ state: 'detached' }); await page.click('#w-refresh'); await page.locator('#w-refresh[aria-busy="true"]').waitFor({ state: 'detached' }); },
    assets: () => page.locator('[aria-labelledby="w-computer"] .wasset').allInnerTexts(),
    async movements() { if (await page.locator('#w-all[aria-expanded="false"]').count()) await page.click('#w-all'); return page.locator('.wlist > li').allInnerTexts(); },
    async pick(label) { const choice = page.locator('.wpick label', { hasText: label }).first(); if (await choice.count()) await choice.click(); },
    async setLimits(limits) {
      if (!await page.locator('#w-limits[open]').count()) await page.click('#w-limits > summary');
      if (await page.locator('#w-limits-edit').count()) await page.click('#w-limits-edit');
      for (const [name, value] of Object.entries(limits)) await page.fill(`#w-limit-${name}`, String(value));
      await page.locator('.wlimits button[type=submit]').click();
      await page.locator('#w-limits-edit').waitFor();
    },
    async request(asset, amount) {
      await wallet.home(); await page.click('#w-receive'); await wallet.pick(asset);
      await page.locator('.wcode').waitFor();
      if (amount) {
        const first = await text('.wcode');
        await page.fill('#w-ask', amount); await page.locator('#w-ask ~ button').click();
        await page.waitForFunction(old => { const code = document.querySelector('.wcode')?.textContent; return code && code !== old; }, first);
      }
      return text('.wcode');
    },
    async fillSend({ asset, to, amount, feeRate }) {
      await wallet.home(); await page.click('#w-send'); await wallet.pick(asset);
      await page.fill('#w-to', to); await page.fill('#w-amount', amount);
      if (feeRate) { await page.selectOption('#w-fee', 'own'); await page.fill('#w-rate', feeRate); }
      await page.click('#w-check');
    },
    async review(send) { await wallet.fillSend(send); await page.locator('#w-confirm').waitFor(); return text('[data-place="wallet:review"]'); },
    // What the page says instead of a review.
    async refusal(send) { await wallet.fillSend(send); const problem = page.locator('.werr, [role=alert] .walert'); await problem.first().waitFor(); return (await problem.allInnerTexts()).join(' '); },
    async outcome() { await page.locator('[data-place="wallet:sent"]').waitFor({ timeout: 90_000 }); return text('[data-place="wallet:sent"] .wempty'); },
    async confirm() { await page.click('#w-confirm'); return wallet.outcome(); },
    resize: (width, height) => page.setViewportSize({ width, height }),
    close: () => app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {}),
    kill: () => app.process().kill('SIGKILL'),
    quit: () => app.evaluate(({ app: electron }) => { electron.quit(); }).catch(() => {}),
    exited: new Promise(resolve => app.process().once('exit', resolve)),
  };
  return wallet;
}
