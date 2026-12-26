// Optional native smoke test: the warning for a revocation that is not saved survives a reload and can be retried.
// All state lives in a temporary home. Run npm run build first; BITCODE_PLAYWRIGHT_MODULE can name the Playwright module.
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureCertificate } from '../core/lan.mjs';
const { _electron } = await import(process.env.BITCODE_PLAYWRIGHT_MODULE || 'playwright');
const desktop = fileURLToPath(new URL('../', import.meta.url)), temp = mkdtempSync(path.join(os.tmpdir(), 'bitcode-phones-ui-'));
const env = { ...process.env, BITCODE_HOME: path.join(temp, 'state') }; delete env.ELECTRON_RUN_AS_NODE;
const dir = path.join(env.BITCODE_HOME, 'desktop'), list = path.join(dir, 'lan-devices.json');
mkdirSync(dir, { recursive: true });
writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ lang: 'it', remoteMode: 'lan' }));
writeFileSync(path.join(dir, 'lan.json'), JSON.stringify({ port: 47_341 }));
const der = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'der', type: 'spki' });
const fingerprint = Buffer.from(ensureCertificate(dir).fingerprint.replaceAll(':', ''), 'hex').toString('base64url');
const phone = { deviceId: `d_${createHash('sha256').update(der).digest('hex').slice(0, 32)}`, publicKey: der.toString('base64url'), name: 'Xiaomi 17', linkedAt: 1, lastAccessAt: 1 };
writeFileSync(list, JSON.stringify({ version: 1, fingerprint, devices: [phone] }), { mode: 0o600 });
const app = await _electron.launch({ executablePath: path.join(desktop, 'node_modules/electron/dist/electron'), args: ['--ozone-platform=x11', desktop, `--user-data-dir=${path.join(temp, 'electron')}`], env });
try {
  const page = await app.firstWindow(), errors = []; page.setDefaultTimeout(15_000); page.on('pageerror', error => errors.push(error.message));
  const invoke = (method, params) => page.evaluate(([name, value]) => window.bitcode.invoke(name, value), [method, params]);
  const openRemote = async () => {
    const entry = page.locator('.smore button').filter({ hasText: 'Accesso remoto' });
    await page.locator('.sscroll').waitFor();
    if (!await entry.count()) await page.locator('button.sact').filter({ hasText: 'Altro' }).click();
    await entry.click(); await page.locator('#phones').waitFor();
  };
  const warning = page.locator('#phones [role=alert]').filter({ hasText: 'Xiaomi 17' });
  await openRemote(); assert.equal((await invoke('phones.list')).result.length, 1);
  chmodSync(dir, 0o500);
  await page.getByRole('button', { name: 'Revoca Xiaomi 17' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Revoca', exact: true }).click();
  await warning.waitFor();
  await page.reload(); await openRemote(); await warning.waitFor();
  chmodSync(dir, 0o700);
  await warning.getByRole('button', { name: 'Riprova' }).click(); await warning.waitFor({ state: 'detached' });
  assert.deepEqual(JSON.parse(readFileSync(list, 'utf8')).devices, []);
  assert.deepEqual(errors, []);
  console.log('PASS: unsaved revocation shown after a reload, then saved by the retry.');
} finally { chmodSync(dir, 0o700); await app.evaluate(({ app: electron }) => electron.exit(0)); }
