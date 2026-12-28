// Optional native UI check of the Stats page: the token card, graph btc, its keyboard reading and both themes.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const playwright = await import(process.env.BITCODE_PLAYWRIGHT_MODULE || 'playwright');
const { _electron } = playwright._electron ? playwright : playwright.default;
const desktop = fileURLToPath(new URL('../', import.meta.url));
const temporary = mkdtempSync(path.join(tmpdir(), 'bitcode-stats-ui-'));
const home = path.join(temporary, 'state'), shots = process.env.BITCODE_SMOKE_SHOTS;
mkdirSync(path.join(home, 'desktop'), { recursive: true });
const DAY_MS = 86_400_000, now = Date.now();
const run = (daysAgo, inputTokens, outputTokens) => JSON.stringify({ at: now - daysAgo * DAY_MS, startedAt: now - daysAgo * DAY_MS - 60_000, projectId: 'p_demo', model: 'demo/model', state: 'success', inputTokens, outputTokens });
writeFileSync(path.join(home, 'desktop', 'usage.jsonl'), [run(70, 4100, 900), run(46, 801_400, 61_200), run(7, 47_800, 8_300), run(2, 768_300, 63_926), run(0.9, 8_700, 1_700)].join('\n') + '\n');
const env = { ...process.env, BITCODE_HOME: home }; delete env.ELECTRON_RUN_AS_NODE; delete env.BITCODE_MODEL;
let app;
try {
  app = await _electron.launch({ executablePath: path.join(desktop, 'node_modules/electron/dist/electron'),
    args: [desktop, '--no-sandbox', '--ozone-platform=x11', `--user-data-dir=${path.join(temporary, 'electron')}`], env });
  const page = await app.firstWindow(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const shoot = async name => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  await page.getByRole('button', { name: 'Activity', exact: true }).waitFor();
  if (!await page.getByRole('button', { name: 'Stats', exact: true }).count()) await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  const chart = page.getByRole('slider', { name: 'Tokens per day' });
  await chart.waitFor();
  await page.locator('.seg button').last().click();
  await page.waitForFunction(() => document.querySelector('.gbtc-plot')?.getAttribute('aria-valuemax') === '70');
  await page.waitForTimeout(950); await shoot('drawing');
  await page.waitForTimeout(2500); await shoot('drawn');
  const overflowing = await page.evaluate(() => [...document.querySelectorAll('.stat .n')].filter(value => value.scrollWidth > value.clientWidth).map(value => value.textContent));
  assert.deepEqual(overflowing, []);
  assert.equal(await page.locator('.stat .n').nth(1).innerText(), '1.77M');
  await chart.focus(); await page.keyboard.press('End'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
  assert.match(await chart.getAttribute('aria-valuetext'), /Total tokens 832,226, Written by the model 63,926, Runs? 1/i);
  assert.match(await page.locator('.gbtc-readout').innerText(), /832,226/);
  await page.waitForTimeout(700); await shoot('reading');
  await page.keyboard.press('Escape'); assert.equal(await page.locator('.gbtc-card').isVisible(), false);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await chart.focus(); await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(700); await shoot('light');
  for (let repeat = 0; repeat < 20; repeat++) { await page.locator('.seg button').nth(repeat % 4).click(); await page.locator('.gbtc-plot > svg path').first().waitFor({ state: 'attached' }); }
  await page.waitForTimeout(500);
  assert.deepEqual(errors, []);
  console.log('PASS: short token total, quiet days, keyboard reading, light theme, 20 period changes, no renderer errors.');
} finally {
  if (app) await app.evaluate(({ app }) => app.exit(0));
}
