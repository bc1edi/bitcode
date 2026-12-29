// Drives the overlay of "Ask about the screen" in headless Chromium: the real UI bundle, a fake bridge and a painted
// 4K capture. Nothing on this computer is captured.
//   BITCODE_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node desktop/tests/screen-overlay-smoke.mjs [screenshot folder]
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { readProactivity } from '../core/proactivity.mjs';
import { createScreenAsk } from '../core/screen-ask.mjs';

const playwright = await import(process.env.BITCODE_PLAYWRIGHT_MODULE || 'playwright');
const { chromium } = playwright.chromium ? playwright : playwright.default;
const browser = await chromium.launch({ args: ['--allow-file-access-from-files'] });
const ui = fileURLToPath(new URL('../ui', import.meta.url)), out = mkdtempSync(path.join(tmpdir(), 'bitcode-overlay-')), shots = process.argv[2];
await build({ bundle: true, platform: 'browser', format: 'esm', target: 'chrome140', entryPoints: [path.join(ui, 'app.js')], outfile: path.join(out, 'app.js'), loader: { '.css': 'css' }, logLevel: 'warning' });
for (const name of ['index.html', 'styles.css']) cpSync(path.join(ui, name), path.join(out, name));

const WIDTH = 3840, HEIGHT = 2160;
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), errors = [], calls = [], stored = [];
  page.on('pageerror', error => errors.push(error.message));

  // Every pixel says where it is, so a shifted crop or an uncovered pixel shows up.
  const painter = await browser.newPage();
  const capture = Buffer.from(await painter.evaluate(async ([width, height]) => {
    const canvas = new OffscreenCanvas(width, height), context = canvas.getContext('2d'), picture = context.createImageData(width, height);
    for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) picture.data.set([x & 255, y & 255, (x >> 8) | ((y >> 8) << 4), 255], i);
    context.putImageData(picture, 0, 0);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
    let text = ''; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(text);
  }, [WIDTH, HEIGHT]), 'base64');
  await painter.close();

  let captures = 0;
  const window = {}, display = { id: 1, size: { width: WIDTH, height: HEIGHT }, scaleFactor: 1 };
  const send = (_, payload) => page.evaluate(value => globalThis.emitEvent({ channel: 'screen', payload: value }), payload);
  const screenAsk = createScreenAsk({
    desktopCapturer: { getSources: async () => [{ display_id: '1', thumbnail: { isEmpty: () => false, toBitmap: () => Buffer.from([1, 1, 1, 255]), toPNG: () => capture } }] },
    screen: { getCursorScreenPoint: () => ({}), getDisplayNearestPoint: () => display }, screenAccess: () => 'granted', openWindow: () => window, send,
    storeFor: async () => ({ put: ({ top, bytes }) => { stored.push(Buffer.from(bytes)); return { top, rel: `allegati/${top}`, size: bytes.length }; } }), createId: () => `capture-${++captures}`,
  });
  const chat = { sessionId: 's1', projectId: 'p1', name: 'Demo', mode: 'assisted', model: 'ollama/llama3', satModels: {}, satId: '', updatedAt: 1, todo: [] };
  let lang = 'en', view = 'chat';
  const replies = {
    'app.info': { version: '0', platform: 'linux', secretStore: { secure: true }, secrets: [] }, 'project.list': [{ projectId: 'p1', name: 'Demo', root: '/demo' }],
    'session.list': [chat], 'session.open': { ...chat, messages: [], pending: [] }, 'model.describe': { spec: 'ollama/llama3', acceptsImages: false }, 'queue.get': { items: [] },
    'proactivity.get': { settings: readProactivity(undefined), alerts: [] },
    'library.list': { agents: [], skills: [], mcp: [] }, 'models.available': { local: [], idle: [], cloud: [] }, 'app.autostart.get': { supported: false, enabled: false },
    'shell.get': { quake: false, quakeKey: 'Control+`', miniKey: false, screenKey: true, registered: { screen: false } },
  };
  await page.exposeFunction('callMain', async (method, params) => {
    calls.push(method);
    try {
      if (method === 'app.status') return { ok: true, result: { settings: { lang, theme: 'dark' }, defaultModel: { spec: 'ollama/llama3' }, runs: [], pending: [], projects: replies['project.list'], sandbox: { available: true } } };
      if (screenAsk.methods[method]) {
        const result = await screenAsk.methods[method]({ ...params, ...(params.png ? { png: new Uint8Array(Buffer.from(params.png, 'base64')) } : {}) }, window);
        return { ok: true, result: result.png ? { ...result, png: Buffer.from(result.png).toString('base64') } : result };
      }
      return { ok: true, result: replies[method] ?? [] };
    } catch (error) { return { ok: false, error: { code: error.code, message: error.message } }; }
  });
  await page.addInitScript(() => {
    const listeners = new Set(), decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
    const encode = bytes => { let text = ''; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(text); };
    globalThis.emitEvent = message => { for (const listener of listeners) listener(message); };
    globalThis.bitcode = {
      subscribe: listener => listeners.add(listener),
      invoke: async (method, params = {}) => {
        const reply = await globalThis.callMain(method, params?.png ? { ...params, png: encode(params.png) } : params);
        return reply.result?.png ? { ...reply, result: { ...reply.result, png: decode(reply.result.png) } } : reply;
      },
    };
  });
  const openPage = async () => { await page.goto(pathToFileURL(path.join(out, 'index.html')).href); await page.locator('#prompt').waitFor(); };
  const dialog = page.locator('dialog.screenask[open]'), stage = dialog.locator('.sa-stage'), confirm = dialog.locator('footer .primary');
  const startCapture = async () => { await screenAsk.ask(); await dialog.waitFor(); await page.waitForFunction(() => document.querySelector('.screenask[open] canvas').clientWidth > 300); };
  const shot = name => shots && page.screenshot({ path: path.join(shots, `${name}.png`) });
  const drag = async (from, to) => {
    const bounds = await stage.boundingBox(), at = ([x, y]) => [bounds.x + x * bounds.width, bounds.y + y * bounds.height];
    await page.mouse.move(...at(from)); await page.mouse.down(); await page.mouse.move(...at(to), { steps: 8 }); await page.mouse.up();
  };
  const boxOf = async kind => dialog.locator(`.sa-box.${kind}`).last().evaluate((node, [width, height]) => { const { left, top, width: w, height: h } = node.style; return { x: Math.round(parseFloat(left) * width / 100), y: Math.round(parseFloat(top) * height / 100), width: Math.round(parseFloat(w) * width / 100), height: Math.round(parseFloat(h) * height / 100) }; }, [WIDTH, HEIGHT]);
  const pixelsOf = png => page.evaluate(async text => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(text), c => c.charCodeAt(0))])), canvas = new OffscreenCanvas(bitmap.width, bitmap.height), context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    return { width: bitmap.width, height: bitmap.height, data: [...context.getImageData(0, 0, bitmap.width, bitmap.height).data] };
  }, png.toString('base64'));

  await openPage();
  await startCapture();
  assert.equal(await confirm.isDisabled(), true, 'without a crop nothing can be attached');
  await page.keyboard.press('Enter');
  assert.ok(await dialog.isVisible());
  await drag([.5, .5], [.502, .502]);
  assert.match(await dialog.locator('.sa-problem').textContent(), /at least 24 px/);
  await drag([.2, .2], [.3, .35]);
  await dialog.locator('[data-tool=redaction]').click();
  await drag([.18, .3], [.24, .5]); // starts and ends outside the crop
  await dialog.locator('[data-tool=highlight]').click();
  await drag([.22, .22], [.28, .33]); // crosses the cover
  assert.equal(await dialog.getByText('Remove last').isDisabled(), false);
  await page.getByText('is not known to read images').waitFor();
  await shot('overlay-en');
  const crop = await boxOf('crop'), cover = await boxOf('redaction');
  await confirm.click();
  await dialog.waitFor({ state: 'detached' });
  await page.locator('.achip').getByText('schermata.png').waitFor();
  assert.equal(stored.length, 1);
  assert.equal(calls.includes('chat.submit'), false, 'the user sends the question');
  const image = await pixelsOf(stored[0]);
  assert.deepEqual([image.width, image.height], [crop.width, crop.height]);
  const longest = await page.evaluate(() => new Promise(resolve => new PerformanceObserver(list => resolve(Math.max(...list.getEntries().map(({ duration }) => duration)))).observe({ type: 'longtask', buffered: true })));
  console.log(`longest main-thread task, page start and fake bridge included: ${Math.round(longest)} ms`);
  let covered = 0, shown = 0, marked = 0;
  for (let y = 0, i = 0; y < image.height; y++) for (let x = 0; x < image.width; x++, i += 4) {
    const [px, py] = [x + crop.x, y + crop.y], pixel = image.data.slice(i, i + 4);
    const isCovered = px >= cover.x && px < cover.x + cover.width && py >= cover.y && py < cover.y + cover.height;
    if (isCovered) { assert.deepEqual(pixel, [0, 0, 0, 255]); covered++; }
    else if (pixel[0] === (px & 255) && pixel[1] === (py & 255) && pixel[2] === ((px >> 8) | ((py >> 8) << 4))) shown++;
    else marked++;
  }
  assert.ok(covered > 1000 && shown > marked * 10 && marked > 100, `covered ${covered}, shown ${shown}, highlighted ${marked}`);
  console.log(`crop ${image.width}×${image.height} at native pixels; covered ${covered}, unchanged ${shown}, highlighted ${marked}`);

  // Keyboard only.
  await startCapture();
  assert.equal(await stage.evaluate(node => node === document.activeElement), true);
  await page.keyboard.press('Space');
  const centered = await boxOf('crop');
  assert.deepEqual(centered, { x: 960, y: 540, width: 1920, height: 1080 });
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Control+ArrowUp');
  for (let i = 0; i < 200; i++) await page.keyboard.press('Shift+ArrowLeft');
  assert.deepEqual(await boxOf('crop'), { x: 950, y: 539, width: 24, height: 1080 });
  for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement === document.body || document.querySelector('.screenask[open]').contains(document.activeElement)), true, 'focus stays in the overlay'); }
  await stage.focus();
  await page.keyboard.press('Enter');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(stored.length, 2);

  // Esc at every step.
  for (const prepare of [async () => {}, () => drag([.2, .2], [.4, .4]), async () => { const b = await stage.boundingBox(); await page.mouse.move(b.x + 50, b.y + 50); await page.mouse.down(); await page.mouse.move(b.x + 200, b.y + 200); }]) {
    await startCapture(); await prepare();
    const before = calls.length, screenCalls = () => calls.slice(before).filter(method => method.startsWith('screen.'));
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' }); await page.mouse.up();
    for (let i = 0; i < 50 && !screenCalls().length; i++) await page.waitForTimeout(20);
    assert.deepEqual(screenCalls(), ['screen.cancel']);
    await assert.rejects(async () => screenAsk.methods['screen.image']({ captureId: `capture-${captures}` }, window), { code: 'SCREEN_EXPIRED' });
  }
  assert.equal(stored.length, 2);

  // The page is loaded again while a capture waits: the same capture comes back.
  await startCapture();
  const waiting = captures;
  lang = 'it';
  await openPage(); await startCapture();
  assert.equal(captures, waiting);
  await page.getByText('Chiedi dello schermo').waitFor();
  await drag([.3, .3], [.6, .7]);
  await page.setViewportSize({ width: 980, height: 620 });
  await shot('overlay-it-small');
  const fits = await page.evaluate(() => { const b = document.querySelector('.screenask footer .primary').getBoundingClientRect(), s = document.querySelector('.sa-stage').getBoundingClientRect(); return b.bottom <= innerHeight && b.right <= innerWidth && s.height > 150; });
  assert.ok(fits, 'the overlay fits the smallest window');
  await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });

  await send(null, { type: 'failed', code: 'SCREEN_PERMISSION' });
  await page.getByText('bitcode non può vedere lo schermo').waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => globalThis.emitEvent({ channel: 'navigate', payload: { view: 'settings' } }));
  const row = page.locator('label[for=set-screen-key] + span');
  await row.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(error => { throw new Error([error.message, ...errors].join('\n')); });
  assert.equal(await row.locator('input').isChecked(), true);
  assert.equal(await row.locator('.chip.warn').count(), 1, 'a shortcut taken by another app is visible');
  await shot('settings-it');
  assert.deepEqual(errors, []);
  console.log('screen overlay: ok');
} finally { await browser.close(); rmSync(out, { recursive: true, force: true }); }
