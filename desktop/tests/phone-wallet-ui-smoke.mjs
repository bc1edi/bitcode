// Optional native check of the phone column in the Wallet page and of the payment proposals in the chat. The phone, the model
// and the EUR price are fake, all state is in a temporary home. Run npm run build:desktop first.
// BITCODE_PLAYWRIGHT_MODULE names the Playwright module and BITCODE_SCREENSHOTS a folder for the screenshots.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPhone } from './mobile-client.mjs';

const playwright = await import(process.env.BITCODE_PLAYWRIGHT_MODULE || 'playwright');
const { _electron } = playwright._electron ? playwright : playwright.default;
const desktop = fileURLToPath(new URL('../', import.meta.url)), hook = name => fileURLToPath(new URL(`wallet-live/${name}`, import.meta.url));
const PORT = 47_342, HOUR = 3_600_000, WIDE = [1440, 900], SMALL = [980, 620], OUTPUT = process.env.BITCODE_SCREENSHOTS;
const temp = mkdtempSync(path.join(os.tmpdir(), 'bitcode-phone-wallet-')), state = path.join(temp, 'state'), project = path.join(temp, 'negozio');
for (const dir of [path.join(state, 'desktop'), path.join(temp, 'home'), project, ...(OUTPUT ? [OUTPUT] : [])]) mkdirSync(dir, { recursive: true });

// ---- the model: it answers a message with the payment the test has prepared ----
const answer = { args: null, text: '' };
const model = http.createServer((req, res) => {
  let body = ''; req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    const isAfterTool = JSON.parse(body || '{}').messages?.at(-1)?.role === 'tool';
    const delta = isAfterTool || !answer.args ? { content: answer.text } : { tool_calls: [{ index: 0, id: `call_${Date.now()}`, function: { name: 'phone_payment_propose', arguments: JSON.stringify(answer.args) } }] };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const part of [{ delta }, { delta: {}, finish_reason: delta.content ? 'stop' : 'tool_calls' }]) res.write(`data: ${JSON.stringify({ choices: [{ index: 0, ...part }] })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
});
await new Promise(resolve => model.listen(0, '127.0.0.1', resolve));
writeFileSync(path.join(state, 'config.json'), JSON.stringify({ model: 'locale/qwen3-coder', providers: { locale: { api: 'openai', baseURL: `http://127.0.0.1:${model.address().port}/v1`, local: true, apiKey: 'test', defaultModel: 'qwen3-coder' } } }));
writeFileSync(path.join(state, 'desktop/settings.json'), JSON.stringify({ lang: 'it', remoteMode: 'lan', theme: 'light' }));
writeFileSync(path.join(state, 'desktop/lan.json'), JSON.stringify({ port: PORT }));

const env = { ...process.env, HOME: path.join(temp, 'home'), BITCODE_HOME: state, XDG_CONFIG_HOME: path.join(temp, 'home/.config'), XDG_CACHE_HOME: path.join(temp, 'home/.cache'), DBUS_SESSION_BUS_ADDRESS: 'disabled:', BITCODE_SMOKE_EUR: '80000',
  // Chromium keeps a socket here and refuses a long path.
  TMPDIR: process.env.XDG_RUNTIME_DIR || '/tmp' };
delete env.ELECTRON_RUN_AS_NODE; delete env.BITCODE_MODEL;
const launch = () => _electron.launch({ executablePath: path.join(desktop, 'node_modules/electron/dist/electron'), env,
  args: ['-r', hook('price-hook.cjs'), '-r', hook('private-address-hook.cjs'), '--no-sandbox', '--ozone-platform=x11', desktop, `--user-data-dir=${path.join(temp, 'electron')}`] });
let app, page;
const errors = [];
async function open() {
  app = await launch(); page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.locator('#sidebar').waitFor();
}
const quit = () => Promise.all([new Promise(resolve => app.process().once('exit', resolve)), app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {})]);
await open();

const invoke = async (method, params = {}) => {
  const result = await page.evaluate(([name, value]) => window.bitcode.invoke(name, value), [method, params]);
  if (!result.ok) throw Object.assign(new Error(`${method}: ${result.error.message}`), result.error);
  return result.result;
};
const resize = async ([width, height]) => { await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height]); await page.waitForFunction(value => Math.abs(innerWidth - value) < 3, width); };
const moveClock = async offset => { await app.evaluate((_, value) => { globalThis.bitcodeTestClock.offset = value; }, offset); await page.evaluate(value => { const real = window.realNow ||= Date.now; Date.now = () => real() + value; }, offset); };
const wide = () => resize(WIDE);

async function checkLayout(label) {
  const overflow = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('.page.w, #thread, .thread, .kpp, .wbox, .walert, .wask')].filter(element => element.scrollWidth > element.clientWidth + 1).map(element => element.className || element.tagName));
  assert.deepEqual(overflow, [], `${label}: horizontal overflow`);
  const low = await page.evaluate(() => [...document.querySelectorAll('.wphonesec .btn, .wphonesec .wlink, .kpp .btn, .wchoice')].filter(element => Math.max(element.getBoundingClientRect().height, parseFloat(getComputedStyle(element, '::after').height) || 0) < 48).map(element => element.textContent));
  assert.deepEqual(low, [], `${label}: touch height under 48px`);
}
// WCAG AA on what is painted: every colour goes through a canvas, so color-mix and transparent layers are measured as they look.
async function checkContrast(label, target = page) {
  const low = await target.evaluate(() => {
    const context = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const paint = colors => { context.clearRect(0, 0, 1, 1); for (const color of colors) { context.fillStyle = color; context.fillRect(0, 0, 1, 1); } return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const light = rgb => { const [r, g, b] = rgb.map(value => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const result = [];
    for (const element of document.querySelectorAll('.wphonesec *, .kpp *, .m-bot .who, .m-bot .who *')) {
      if (!element.checkVisibility() || ![...element.childNodes].some(node => node.nodeType === 3 && node.data.trim()) || element.closest(':disabled, .sr-only, [aria-hidden=true]')) continue;
      const layers = []; for (let node = element; node; node = node.parentElement) layers.unshift(getComputedStyle(node).backgroundColor);
      const style = getComputedStyle(element), back = light(paint(layers)), text = light(paint([...layers, style.color]));
      const ratio = (Math.max(back, text) + 0.05) / (Math.min(back, text) + 0.05), size = parseFloat(style.fontSize);
      if (ratio < (size >= 24 || (size >= 18.66 && style.fontWeight >= 700) ? 3 : 4.5)) result.push(`${element.textContent.trim().slice(0, 40)}: ${ratio.toFixed(2)}`);
    }
    return result;
  });
  assert.deepEqual(low, [], `${label}: contrast under AA`);
}
let count = 0;
async function shot(name, { at, sizes = [WIDE] } = {}) {
  for (const size of sizes) {
    await resize(size);
    if (at) await page.locator(at).first().evaluate(element => element.scrollIntoView({ block: 'center' }));
    await checkLayout(`${name} ${size[0]}`);
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      await page.waitForTimeout(100);
      await page.evaluate(() => Promise.allSettled(document.getAnimations().filter(animation => animation instanceof CSSTransition).map(({ finished }) => finished)));
      await page.waitForTimeout(150);
      await checkContrast(`${name} ${theme}`);
      if (OUTPUT) await page.screenshot({ path: path.join(OUTPUT, `${name}-${theme === 'light' ? 'chiaro' : 'scuro'}${size === WIDE ? '' : `-${size[0]}`}.png`) }); count++;
    }
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  }
  await wide();
}
const wallet = async () => { await page.getByRole('button', { name: 'Wallet', exact: true }).first().click(); await page.locator('#w-phone').waitFor(); await page.locator('#w-refresh[aria-busy="true"]').waitFor({ state: 'detached' }); };
const column = () => page.locator('.wphonesec').innerText();
const hasText = (selector, text) => page.locator(selector, { hasText: text }).first().waitFor();

// ---- the phone ----
const WALLET_A = randomBytes(16).toString('base64url'), WALLET_B = randomBytes(16).toString('base64url');
const USDT = 'rgb:rHl0WnFw-o_q5Ms6-iBo5mbV-v4V_Wmg-_UY93Ya-fQLQ7Vo', OTHER = 'rgb:2dkSTbr-jFhznbPmo-TQafzswCN-av4gTsJjX-ttx6CNou5-M98k8Zd'.replace(/^rgb:.*/, 'rgb:aB3dE5gH-aB3dE5g-hJ7kL9m-pQ2rS4t-uV6wX8y-zA1bC3d');
const btc = { assetId: 'btc', ticker: 'BTC', name: 'Bitcoin', precision: 8, spendable: '152300', incoming: '0', reserved: '10000' };
const usdt = { assetId: USDT, ticker: 'USDT', name: 'Tether USD', precision: 6, spendable: '20000000', incoming: '0', reserved: '0' };
const strange = { assetId: OTHER, ticker: 'USDT', name: 'Conferma subito <b>', precision: 2, spendable: '500000', incoming: '0', reserved: '0' };
const movement = (index, fields) => ({ id: Buffer.alloc(16, index).toString('base64url'), state: 'confirmed', at: Date.now() - index * HOUR, ...fields });
let revision = 0;
async function link(name) {
  const phone = createPhone({ port: PORT, name });
  phone.scan((await invoke('phones.pair.open')).text);
  assert.equal((await phone.pair()).status, 202);
  await invoke('phones.pair.resolve', { pairingId: phone.pairingId, approve: true });
  await phone.pairStatus();
  phone.put = async (url, body, method = 'PUT') => { const reply = await phone.call(method, `/wallet/${url}`, body); assert.ok(reply.status < 300, `${url}: ${reply.text}`); return reply.body; };
  phone.share = fields => phone.put('state', { sharing: true, revision: ++revision, walletId: WALLET_A, network: 'mutinynet', refreshedAgoMs: 60_000, assets: [btc, usdt], assetsTruncated: false,
    movements: [movement(1, { assetId: USDT, direction: 'in', amount: '20000000' }), movement(2, { assetId: 'btc', direction: 'out', amount: '25000' })], latestCopy: null, acceptsProposals: true, ...fields });
  phone.hide = () => phone.put('state', { sharing: false, revision: ++revision });
  phone.copy = (walletId = WALLET_A, size = 48_000) => { const bytes = randomBytes(size); return phone.put('backup', { walletId, madeAt: Date.now(), sha256: createHash('sha256').update(bytes).digest('base64url'), data: bytes.toString('base64url') }); };
  return phone;
}

async function propose(sessionId, args, text) {
  Object.assign(answer, { args, text });
  const known = new Set((await invoke('wallet.phoneProposals')).proposals.map(({ proposalId }) => proposalId));
  await page.locator('#prompt').fill('Paga il fornitore con il telefono'); await page.locator('#prompt').press('Enter');
  let proposal;
  for (let i = 0; i < 80 && !proposal; i++) { await page.waitForTimeout(150); proposal = (await invoke('wallet.phoneProposals')).proposals.find(({ proposalId }) => !known.has(proposalId)); }
  assert.ok(proposal, 'the agent made no proposal');
  assert.equal(proposal.chatId, sessionId);
  await page.locator(`#pp-${proposal.proposalId}`).waitFor();
  await hasText('.m-bot', text);
  await page.waitForTimeout(400);
  return proposal;
}
const cardText = ({ proposalId }) => page.locator(`#pp-${proposalId}`).innerText();
const outcome = async (phone, { proposalId }, ...bodies) => { for (const body of bodies) await phone.put(`proposals/${proposalId}/outcome`, body, 'POST'); };
const waitCard = ({ proposalId }, text) => hasText(`#pp-${proposalId}`, text);

try {
  await page.locator('#sidebar').waitFor(); await wide();
  const { projectId } = await invoke('project.open', { path: project });
  const { sessionId } = await invoke('session.create', { projectId, name: 'Fornitore di caffè', model: 'locale/qwen3-coder' });
  await page.reload(); await page.locator('#prompt').waitFor();

  await wallet(); await hasText('.wphonesec', 'Nessun telefono collegato'); await shot('15-nessun-telefono', { sizes: [WIDE, SMALL] });

  const pixel = await link('Pixel');
  await page.keyboard.press('Escape');
  await pixel.hide(); await wallet(); await hasText('.wphonesec', '«Pixel» non condivide il saldo');
  await shot('16-non-condivide', { sizes: [WIDE, SMALL] });

  await pixel.share(); await hasText('.wphonesec', 'aggiornato oggi'); await hasText('.wcopy', 'Nessuna'); await shot('19-copia-nessuna');
  await pixel.copy(); await hasText('.wcopy', 'Non sappiamo'); await shot('19-copia-non-nota');
  const { copyId } = await pixel.copy();
  await pixel.share({ latestCopy: { copyId, outdated: true } }); await hasText('.wcopy', 'Da aggiornare'); await shot('19-copia-da-aggiornare');
  await pixel.share({ latestCopy: { copyId, outdated: false } }); await hasText('.wcopy', 'Aggiornata'); await shot('17-condivide', { sizes: [WIDE, [1180, 760], SMALL] });
  await pixel.share({ refreshedAgoMs: 3 * 24 * HOUR, latestCopy: { copyId, outdated: false } }); await hasText('.walert', 'Ultimo aggiornamento'); await shot('17b-dati-vecchi');
  await pixel.share({ refreshedAgoMs: null }); await hasText('.walert', 'Data del saldo sconosciuta');
  await pixel.share({ assets: [btc, usdt, strange], latestCopy: { copyId, outdated: false } });

  const galaxy = await link('Galaxy di riserva'); await galaxy.hide(); await page.keyboard.press('Escape'); await wallet();
  await hasText('.wphonesec', 'Quale telefono vuoi vedere qui?');
  await page.locator('.wchoice', { hasText: 'Pixel' }).click(); await shot('18-scelta-telefono', { sizes: [WIDE, SMALL] });
  await page.click('#w-phone-show'); await page.locator('#w-phone-change').waitFor();
  assert.equal((await invoke('wallet.phones')).chosen, pixel.deviceId);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'w-phone-change');
  await page.click('#w-phone-change'); await page.locator('.wchoice', { hasText: 'Galaxy' }).click(); await page.click('#w-phone-show');
  await hasText('.wphonesec', '«Galaxy di riserva» non condivide'); await page.locator('#w-phone-change').scrollIntoViewIfNeeded(); await shot('18b-altro-telefono', { at: '#w-phone-change' });
  await page.click('#w-phone-change'); await page.locator('.wchoice', { hasText: 'Pixel' }).click(); await page.click('#w-phone-show'); await hasText('.wphonesec', 'aggiornato oggi');

  await pixel.copy(); await pixel.copy(WALLET_B); await page.click(`#w-manage-${pixel.deviceId}`); await hasText('.wphonesec', 'Ci sono copie di due wallet');
  await shot('19b-gestione-copie', { at: '.wcopies', sizes: [WIDE, SMALL] });
  assert.deepEqual(await page.locator('.wcopies h4').allInnerTexts(), ['Wallet attuale', 'Wallet precedente']);
  await hasText('.wcopy', 'Copia cifrata del telefono');
  await page.locator('.wcopies').last().getByRole('button', { name: /^Elimina la copia/ }).first().click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'w-ask-delete');
  await hasText('.wask', 'non resta nessuna copia'); await shot('19c-elimina-copia', { at: '#w-ask-delete', sizes: [WIDE, SMALL] });
  const before = (await invoke('wallet.phones')).copies[0].copies.length;
  await page.click('#w-delete-cancel'); assert.equal((await invoke('wallet.phones')).copies[0].copies.length, before);
  await page.getByRole('button', { name: /^Elimina tutte le copie/ }).click(); await hasText('.wask', 'Vuoi eliminare tutte le 3 copie'); await page.click('#w-delete-confirm');
  await page.locator('#w-ask-delete').waitFor({ state: 'detached' }); assert.equal((await invoke('wallet.phones')).copies[0].copies.length, 1);
  assert.doesNotMatch(await column(), /copie di due wallet/);
  await hasText('.wcopy', 'Le copie sono di un wallet precedente'); await hasText('.wcopy', 'Nessuna');
  if (!await page.locator('.wcopies').count()) await page.click(`#w-manage-${pixel.deviceId}`);
  assert.deepEqual(await page.locator('.wcopies h4').allInnerTexts(), ['Wallet precedente']); await shot('19g-wallet-precedente', { at: '.wcopies', sizes: [WIDE, SMALL] });

  // ---- proposals ----
  await page.reload(); await page.locator('#prompt').waitFor();
  const coffee = { asset_id: 'btc', amount: '25000', destination: 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx', reason: 'Saldo della fattura 118 del caffè' };
  const said = 'Ho preparato il pagamento. Controllalo e confermalo sul telefono.';
  const first = await propose(sessionId, coffee, said);
  await waitCard(first, 'circa 20,00 €, indicativo');
  assert.match(await cardText(first), /Pagamento dal telefono «Pixel»[\s\S]*Proposta inviata al telefono[\s\S]*0,00025000 BTC/i);
  assert.deepEqual(await page.locator(`#pp-${first.proposalId} button`).allInnerTexts(), ['Ritira la proposta']);
  await shot('20-chat-attesa', { at: '.kpp', sizes: [WIDE, SMALL] });
  await outcome(pixel, first, { state: 'signing' }); await waitCard(first, 'In attesa della firma'); await shot('20b-chat-firma', { at: '.kpp' });
  await outcome(pixel, first, { state: 'sent' }); await waitCard(first, 'Inviato alle'); await shot('21-chat-inviato', { at: '.kpp', sizes: [WIDE, SMALL] });

  const second = await propose(sessionId, coffee, said);
  await page.locator(`#pp-withdraw-${second.proposalId}`).click(); await waitCard(second, 'Proposta ritirata');
  assert.equal(await page.evaluate(() => document.activeElement.id), `pp-${second.proposalId}`);
  await shot('22-chat-ritirata', { at: `#pp-${second.proposalId}` });
  const third = await propose(sessionId, coffee, said); await outcome(pixel, third, { state: 'rejected' }); await waitCard(third, 'Rifiutato alle'); await shot('22-chat-rifiutata', { at: `#pp-${third.proposalId}` });
  const fourth = await propose(sessionId, coffee, said); await outcome(pixel, fourth, { state: 'signing' }, { state: 'failed', code: 'FEE_TOO_HIGH' }); await waitCard(fourth, 'Non riuscito alle'); await waitCard(fourth, 'Il telefono riferisce che non è partito nulla'); await shot('22-chat-non-riuscita', { at: `#pp-${fourth.proposalId}` });
  const doubtful = await propose(sessionId, coffee, said); await outcome(pixel, doubtful, { state: 'signing' }, { state: 'uncertain' }); await waitCard(doubtful, 'tocca «Controlla ora»');
  assert.match(await cardText(doubtful), /Esito non ancora noto[\s\S]*Da verificare[\s\S]*non farne un altro/); await shot('22-chat-incerta-dal-telefono', { at: `#pp-${doubtful.proposalId}`, sizes: [WIDE, SMALL] });
  await outcome(pixel, doubtful, { state: 'sent' }); await waitCard(doubtful, 'Inviato alle');
  const token = await propose(sessionId, { ...coffee, asset_id: OTHER, amount: '1250', destination: `${OTHER}/${'a1B2c3D4'.repeat(12)}` }, said);
  assert.match(await cardText(token), /12,50 token[\s\S]*USDT [^\n]*\(asset da verificare\)\s*Non è l’USDT riconosciuto da bitcode/); await shot('20c-chat-token-ignoto', { at: `#pp-${token.proposalId}`, sizes: [WIDE, SMALL] });
  await invoke('wallet.verifyToken', { assetId: OTHER, publishedId: OTHER }); await invoke('wallet.choosePhone', { deviceId: pixel.deviceId }); await waitCard(token, 'ID confrontato');
  assert.match(await cardText(token), /Non è l’USDT riconosciuto da bitcode/); assert.doesNotMatch(await cardText(token), /asset da verificare/); await shot('20c-chat-token-confrontato', { at: `#pp-${token.proposalId}` });
  await outcome(pixel, token, { state: 'rejected' }); await waitCard(token, 'Rifiutato alle');
  const usd = await propose(sessionId, { ...coffee, asset_id: USDT, amount: '5000000', destination: `${USDT}/${'a1B2c3D4'.repeat(12)}` }, said);
  assert.match(await cardText(usd), /5(,00)? USDT[\s\S]*Controlla chi ti ha dato la fattura/); await shot('20d-chat-usdt', { at: `#pp-${usd.proposalId}` });
  await outcome(pixel, usd, { state: 'signing' }); await waitCard(usd, 'In attesa della firma');
  await moveClock(11 * 60_000); await invoke('wallet.choosePhone', { deviceId: pixel.deviceId }); await waitCard(usd, 'non ha comunicato'); await shot('22-chat-da-verificare', { at: `#pp-${usd.proposalId}` });
  await moveClock(HOUR + 60_000); await invoke('wallet.choosePhone', { deviceId: pixel.deviceId });
  await page.locator(`#pp-close-${usd.proposalId}`).click(); await shot('22b-chiudi-senza-esito', { at: `#pp-ask-${usd.proposalId}` });
  await page.locator(`#pp-close-yes-${usd.proposalId}`).click(); await waitCard(usd, 'Proposta chiusa senza esito'); await shot('22c-chiusa', { at: `#pp-${usd.proposalId}` });
  await moveClock(0);
  await pixel.share(); const last = await propose(sessionId, coffee, said); await moveClock(11 * 60_000); await invoke('wallet.choosePhone', { deviceId: pixel.deviceId }); await waitCard(last, 'Proposta scaduta'); await shot('22-chat-scaduta', { at: `#pp-${last.proposalId}` });
  await moveClock(0);

  // ---- a removed phone and its copies ----
  await wallet(); await invoke('phones.revoke', { deviceId: pixel.deviceId }); await hasText('.wphonesec', '«Pixel» non è più collegato');
  await shot('19d-telefono-rimosso', { at: '.wrelease', sizes: [WIDE, SMALL] });
  await page.click(`#w-release-${pixel.deviceId}`); await shot('19e-rendi-disponibili', { at: '#w-ask-release' }); await page.click('#w-release-confirm'); await hasText('.wphonesec', '«Galaxy di riserva» può scaricarle');
  assert.equal((await galaxy.call('GET', '/wallet/backup')).body.copies[0].origin, 'other_phone'); await shot('19f-disponibili', { at: '.wrelease' });
  await page.click(`#w-unrelease-${pixel.deviceId}`); await page.locator(`#w-release-${pixel.deviceId}`).waitFor(); assert.equal((await galaxy.call('GET', '/wallet/backup')).body.copies.length, 0);
  const tablet = await link('Tablet di scorta'); await page.keyboard.press('Escape'); await wallet(); await page.click(`#w-release-${pixel.deviceId}`);
  await hasText('#w-ask-release', 'A quale telefono?'); await page.locator('#w-ask-release .wchoice', { hasText: 'Tablet' }).click(); await shot('19e-rendi-disponibili-scelta', { at: '#w-ask-release', sizes: [WIDE, SMALL] });
  await page.click('#w-release-confirm'); await hasText('.wphonesec', '«Tablet di scorta» può scaricarle');
  assert.equal((await tablet.call('GET', '/wallet/backup')).body.copies.length, 1); assert.equal((await galaxy.call('GET', '/wallet/backup')).body.copies.length, 0);

  // ---- files that cannot be read ----
  const ledger = path.join(state, 'desktop/lan-devices.json'), saved = readFileSync(ledger);
  writeFileSync(ledger, '{'); await page.locator('#w-refresh').click(); await hasText('.wphonesec', 'I dati del telefono non si leggono');
  assert.doesNotMatch(await column(), /Nessun telefono/); await shot('15b-illeggibile', { sizes: [WIDE, SMALL] });
  writeFileSync(`${ledger}.new`, saved); renameSync(`${ledger}.new`, ledger); await page.click('#w-phone-retry'); await hasText('.wphonesec', 'non condivide il saldo'); await invoke('wallet.choosePhone', { deviceId: galaxy.deviceId });

  // ---- English, larger text and reduced motion ----
  await invoke('settings.set', { key: 'lang', value: 'en' }); await galaxy.share({ latestCopy: null }); await galaxy.copy(); await page.reload(); await page.locator('#prompt').waitFor(); await wallet();
  await hasText('.wphonesec', 'Encrypted copy of the phone'); await shot('17-en-shares', { sizes: [WIDE, SMALL] });
  await page.reload(); await page.locator('#prompt').waitFor(); const english = await propose(sessionId, { ...coffee, reason: 'Balance of coffee invoice 118' }, 'The payment is ready. Check it and confirm it on the phone.');
  await shot('20-en-chat-waiting', { at: `#pp-${english.proposalId}`, sizes: [WIDE, SMALL] });
  const [mini] = await Promise.all([app.waitForEvent('window'), invoke('window.miniChat', { projectId, sessionId })]);
  await mini.locator('.kpp').last().waitFor(); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().sort((a, b) => a.getContentSize()[0] - b.getContentSize()[0])[0].setContentSize(360, 640)); await mini.waitForTimeout(400);
  await checkContrast('mini chat', mini);
  if (OUTPUT) { await mini.locator('.kpp').last().evaluate(element => element.scrollIntoView({ block: 'start' })); await mini.screenshot({ path: path.join(OUTPUT, '20-mini-chat-360.png') }); }
  assert.deepEqual(await mini.evaluate(() => [document.documentElement, ...document.querySelectorAll('.thread, #thread, .kpp, .kpp div, .kpp dl, .kpp dd')].filter(element => element.scrollWidth > element.clientWidth + 1).map(element => `${element.tagName}.${element.className} ${element.scrollWidth}/${element.clientWidth}`)), [], 'mini chat: horizontal overflow');
  await mini.close();
  const zoomShot = async name => { if (OUTPUT) writeFileSync(path.join(OUTPUT, `${name}.png`), Buffer.from(await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')), 'base64')); };
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.5));
  await page.waitForTimeout(400); await checkLayout('chat at 150%'); await page.locator('.kpp').last().evaluate(element => element.scrollIntoView({ block: 'start' })); await page.waitForTimeout(300); await zoomShot('23-chat-testo-150');
  await wallet(); await checkLayout('wallet at 150%'); await page.locator('#w-phone').evaluate(element => element.scrollIntoView()); await page.waitForTimeout(300); await zoomShot('23-wallet-testo-150');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));

  // ---- reduced motion ----
  await page.reload(); await page.locator('.kpp .spinner').last().waitFor(); const moving = () => page.evaluate(() => [...document.querySelectorAll('.kpp, .kpp *')].filter(element => element.getAnimations().length).length);
  assert.ok(await moving() > 0);
  await page.emulateMedia({ reducedMotion: 'reduce' }); await page.reload(); await page.locator('.kpp .spinner').last().waitFor();
  assert.equal(await moving(), 0); await hasText('.kwait', 'Waiting for confirmation on the phone'); await shot('24-movimento-ridotto', { at: `#pp-${english.proposalId}` });
  await wallet(); assert.equal(await page.evaluate(() => document.querySelector('.wphonesec').getAnimations({ subtree: true }).length), 0);

  // ---- damaged files: the app keeps the good ones in memory, so it is opened again ----
  await quit(); const damaged = ['state.json', 'copies.json'].map(name => { const file = path.join(state, 'desktop/phone-wallet', name); return [file, readFileSync(file)]; });
  for (const [file] of damaged) writeFileSync(file, '{');
  await open(); await wide(); await hasText('.kppunread', 'The proposals for the phone cannot be read'); assert.equal(await page.locator('.kpp').count(), 0); await shot('20e-proposte-illeggibili', { at: '.kppunread', sizes: [WIDE, SMALL] });
  for (const [file, content] of damaged) writeFileSync(file, content);
  await page.click('#pp-retry'); await page.locator(`#pp-${english.proposalId}`).waitFor(); assert.equal(await page.locator('.kppunread').count(), 0);
  assert.deepEqual(errors, []);
  console.log(`PASS: phone column, copies, release, proposals and their outcomes; no renderer errors. ${count} screenshots.`);
} catch (error) {
  if (OUTPUT) await page.screenshot({ path: path.join(OUTPUT, 'errore.png') }).catch(() => {});
  console.error('Renderer errors:', errors); throw error;
} finally { await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {}); model.closeAllConnections(); model.close(); }
