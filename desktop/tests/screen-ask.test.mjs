// "Ask about the screen" with fake Electron pieces: who can start a capture, who can read it, and what leaves it.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULT_MAX_IMAGE_BYTES } from '../../src/mentions.mjs';
import { createAttachments } from '../core/attachments.mjs';
import { CAPTURE_LIFETIME_MS, MAX_PNG_BYTES, MIN_CROP, boxBetween, centeredBox, clipBox, createScreenAsk, isCrop, moveBox, resizeBox, screenShortcut } from '../core/screen-ask.mjs';
import { setup } from './helpers.mjs';
import { chunk, png } from './png.mjs';

const picture = (width, height, { isEmpty = false, pixel = 200 } = {}) => ({ isEmpty: () => isEmpty, toBitmap: () => Buffer.from([0, 0, 0, 255, pixel, 0, 0, 255]), toPNG: () => Buffer.from(png(width, height)) });
const laptop = { id: 1, size: { width: 200, height: 100 }, scaleFactor: 1 }, external = { id: 2, size: { width: 256, height: 144 }, scaleFactor: 1.5 };

function desk({ display = laptop, sources, access = 'granted', storeFor } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'bitcode-screen-')), store = createAttachments(root), log = [], sent = [], window = { id: 7 };
  let created = 0;
  const { ask, methods } = createScreenAsk({
    desktopCapturer: { getSources: async options => { log.push(['capture', options]); return sources ? sources() : [{ display_id: String(display.id), thumbnail: picture(options.thumbnailSize.width, options.thumbnailSize.height) }]; } },
    screen: { getCursorScreenPoint: () => ({ x: 5, y: 5 }), getDisplayNearestPoint: () => display },
    screenAccess: () => access, storeFor: storeFor?.(store) || (async () => store), createId: () => `capture-${++created}`,
    openWindow: () => { log.push(['window']); return window; }, send: (target, payload) => { assert.equal(target, window); sent.push(payload); },
  });
  const files = () => (existsSync(path.join(root, 'allegati')) ? readdirSync(path.join(root, 'allegati')) : []);
  return { root, ask, methods, log, sent, window, files, last: () => sent.at(-1) };
}
const crop = { x: 10, y: 20, width: 40, height: 30 };
const attachment = (extra = {}) => ({ captureId: 'capture-1', projectId: 'p', crop, png: png(40, 30), ...extra });

test('boxes are clipped to the area they sit in, also when they start before it or end after it', () => {
  const area = { x: 100, y: 50, width: 200, height: 100 };
  assert.deepEqual(clipBox({ x: 90, y: 40, width: 30, height: 30 }, area), { x: 100, y: 50, width: 20, height: 20 });
  assert.deepEqual(clipBox({ x: 290.4, y: 140, width: 500, height: 500 }, area), { x: 290, y: 140, width: 10, height: 10 });
  assert.equal(clipBox({ x: 0, y: 0, width: 100, height: 50 }, area), null);
  for (const broken of [NaN, Infinity, undefined, '4']) assert.throws(() => clipBox({ x: broken, y: 0, width: 5, height: 5 }, area), { code: 'INVALID_PARAMS' });
  const image = { width: 300, height: 200 };
  assert.deepEqual(boxBetween({ x: 250, y: 150 }, { x: 40, y: 400 }, image), { x: 40, y: 150, width: 210, height: 50 });
  assert.deepEqual(moveBox({ x: 280, y: 0, width: 20, height: 20 }, 10, -10, image), { x: 280, y: 0, width: 20, height: 20 });
  assert.deepEqual(resizeBox({ x: 280, y: 0, width: 20, height: 30 }, 10, -10, image, MIN_CROP), { x: 280, y: 0, width: 20, height: 24 });
  assert.ok(isCrop(centeredBox({ x: 0, y: 0, ...image }, .5), image));
  for (const bad of [null, { ...crop, x: NaN }, { ...crop, x: 1.5 }, { ...crop, width: 23 }, { ...crop, x: 261 }, { ...crop, y: -1 }]) assert.equal(isCrop(bad, image), false);
});

test('the display under the cursor is captured at its own pixels before bitcode is shown', async () => {
  const other = { display_id: '1', thumbnail: picture(200, 100) }, wanted = { display_id: '2', thumbnail: picture(384, 216) };
  const { ask, log, methods, window, last } = desk({ display: external, sources: () => [other, wanted] });
  await ask();
  assert.deepEqual(log, [['capture', { types: ['screen'], thumbnailSize: { width: 384, height: 216 } }], ['window']]);
  assert.deepEqual(last(), { type: 'captured', captureId: 'capture-1' });
  const image = methods['screen.image']({ captureId: 'capture-1' }, window);
  assert.deepEqual([image.width, image.height], [384, 216]);
  assert.deepEqual(image.png, png(384, 216));
});

test('a refused, empty, black or ambiguous capture ends with a code and never with an image', async () => {
  const thumbnail = picture(200, 100);
  const cases = [
    [{ sources: () => [] }, 'SCREEN_UNAVAILABLE'], [{ sources: () => { throw new Error('portal refused'); } }, 'SCREEN_UNAVAILABLE'],
    [{ sources: () => [{ display_id: '1', thumbnail: picture(200, 100, { isEmpty: true }) }] }, 'SCREEN_UNAVAILABLE'],
    [{ sources: () => [{ display_id: '1', thumbnail: picture(200, 100, { pixel: 0 }) }] }, 'SCREEN_UNAVAILABLE'],
    [{ sources: () => [{ display_id: '', thumbnail }, { display_id: '', thumbnail }] }, 'SCREEN_UNMATCHED'], [{ access: 'denied' }, 'SCREEN_PERMISSION'],
  ];
  for (const [options, code] of cases) {
    const { ask, sent, methods, window } = desk(options);
    await ask();
    assert.deepEqual(sent, [{ type: 'failed', code }]);
    assert.throws(() => methods['screen.image']({ captureId: 'capture-1' }, window), { code: 'SCREEN_EXPIRED' });
  }
  const portal = desk({ sources: () => [{ display_id: '', thumbnail }] });
  await portal.ask();
  assert.equal(portal.last().type, 'captured', 'the only screen, chosen in the system dialog, has no display id');
});

test('a system dialog nobody answers stops waiting, and a second press meanwhile starts nothing', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { ask, sent, log } = desk({ sources: () => new Promise(() => {}) });
    const waiting = ask();
    await ask();
    assert.equal(log.length, 1);
    mock.timers.tick(2 * 60_000);
    await waiting;
    assert.deepEqual(sent, [{ type: 'failed', code: 'SCREEN_UNAVAILABLE' }]);
  } finally { mock.timers.reset(); }
});

test('only the crop is written, once, and only by the window that got the capture', async () => {
  const { ask, methods, window, files, root } = desk();
  await ask();
  const mini = { id: 8 };
  assert.throws(() => methods['screen.image']({ captureId: 'capture-1' }, mini), { code: 'FORBIDDEN_ORIGIN' });
  await assert.rejects(methods['screen.attach'](attachment(), mini), { code: 'FORBIDDEN_ORIGIN' });
  methods['screen.cancel']({ captureId: 'capture-1' }, mini);
  const twice = await Promise.allSettled([methods['screen.attach'](attachment(), window), methods['screen.attach'](attachment(), window)]);
  assert.deepEqual(twice.map(({ status, reason }) => reason?.code || status), ['fulfilled', 'SCREEN_BUSY']);
  assert.deepEqual(twice[0].value, { name: 'schermata.png', rel: 'allegati/schermata.png', isDir: false, files: 1, size: png(40, 30).length, kind: 'image' });
  assert.deepEqual(new Uint8Array(readFileSync(path.join(root, 'allegati/schermata.png'))), png(40, 30));
  await assert.rejects(methods['screen.attach'](attachment(), window), { code: 'SCREEN_EXPIRED' });
  assert.throws(() => methods['screen.image']({ captureId: 'capture-1' }, window), { code: 'SCREEN_EXPIRED' });
  assert.deepEqual(files(), ['schermata.png']);
});

test('anything but a clean PNG of the declared crop is refused, and the crop can be tried again', async () => {
  const { ask, methods, window, files } = desk();
  await ask();
  const text = chunk('tEXt', Buffer.from('Author\0someone'));
  const refused = [
    [{ png: new Uint8Array(Buffer.from('GIF89a..........')) }, 'SCREEN_INVALID'], [{ png: png(40, 30).subarray(0, 60) }, 'SCREEN_INVALID'],
    [{ png: png(200, 100) }, 'SCREEN_INVALID'], [{ png: png(40, 30, [text]) }, 'SCREEN_INVALID'], [{ png: 'iVBORw0KGgo=' }, 'INVALID_PARAMS'],
    [{ png: png(10, 10), crop: { ...crop, width: 10, height: 10 } }, 'INVALID_PARAMS'], [{ png: png(400, 300), crop: { x: 0, y: 0, width: 400, height: 300 } }, 'INVALID_PARAMS'],
    [{ png: png(40, 30), crop: { ...crop, x: 180 } }, 'INVALID_PARAMS'], [{ png: new Uint8Array(MAX_PNG_BYTES + 1) }, 'SCREEN_TOO_LARGE'],
  ];
  for (const [change, code] of refused) await assert.rejects(methods['screen.attach'](attachment(change), window), { code });
  assert.deepEqual(files(), []);
  await methods['screen.attach'](attachment(), window);
  assert.deepEqual(files(), ['schermata.png']);
  assert.ok(MAX_PNG_BYTES <= DEFAULT_MAX_IMAGE_BYTES, 'what can be attached can be sent to a model');
});

test('cancelling drops the image and writes nothing, also while the crop is on its way', async () => {
  let openStore;
  const { ask, methods, window, files, last } = desk({ storeFor: store => () => new Promise(resolve => { openStore = () => resolve(store); }) });
  await ask();
  const attaching = methods['screen.attach'](attachment(), window);
  methods['screen.cancel']({ captureId: 'capture-1' }, window);
  openStore();
  await assert.rejects(attaching, { code: 'SCREEN_EXPIRED' });
  assert.throws(() => methods['screen.image']({ captureId: 'capture-1' }, window), { code: 'SCREEN_EXPIRED' });
  assert.deepEqual(files(), []);
  await ask();
  assert.equal(last().captureId, 'capture-2');
});

test('a pending capture is offered again instead of taking a new one, and expires', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { ask, log, sent, methods, window } = desk();
    await ask(); await ask();
    assert.equal(log.filter(([what]) => what === 'capture').length, 1);
    assert.deepEqual(sent.map(({ captureId }) => captureId), ['capture-1', 'capture-1']);
    mock.timers.tick(CAPTURE_LIFETIME_MS);
    assert.deepEqual(sent.at(-1), { type: 'expired', captureId: 'capture-1' });
    await assert.rejects(methods['screen.attach'](attachment(), window), { code: 'SCREEN_EXPIRED' });
  } finally { mock.timers.reset(); }
});

test('no page, phone, LAN or attach client can start a capture or read one through the controller', async () => {
  const { methods } = desk(), { c } = setup();
  try {
    assert.deepEqual(Object.keys(methods), ['screen.image', 'screen.attach', 'screen.cancel']);
    for (const origin of ['ui:1', 'remote', 'attach']) for (const method of [...Object.keys(methods), 'screen.ask']) {
      await assert.rejects(c.invoke(method, {}, origin), error => ['NOT_FOUND', 'FORBIDDEN_ORIGIN'].includes(error.code));
    }
  } finally { c.shutdown(); }
  assert.deepEqual([screenShortcut('linux'), screenShortcut('win32'), screenShortcut('darwin')], ['Alt+Q', 'Alt+Q', 'Option+Space']);
});
