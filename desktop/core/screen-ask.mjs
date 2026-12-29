// "Ask about the screen": one capture at a time, kept in memory until the user attaches a crop, cancels
// or lets it expire. main.mjs passes the Electron pieces; the overlay shares the geometry, so nothing
// here imports Node or Electron.
export const MIN_CROP = 24;
// Every PNG that can be attached also fits the image limit of a model request.
export const MAX_PNG_BYTES = 5 * 1024 * 1024;
export const CAPTURE_LIFETIME_MS = 5 * 60_000;
const PICKER_TIMEOUT_MS = 2 * 60_000;
const FILE_NAME = 'schermata.png';

export const screenShortcut = platform => (platform === 'darwin' ? 'Option+Space' : 'Alt+Q');

const fail = (code, message = code) => Object.assign(new Error(message), { code });

// ---- geometry: every box is in pixels of the capture ----
const limit = (value, low, high) => Math.min(Math.max(value, low), high);
const SIDES = ['x', 'y', 'width', 'height'];

/** The part of a box inside an area, or null when they do not touch. */
export function clipBox(box, area) {
  if (!SIDES.every(side => Number.isFinite(box?.[side]))) throw fail('INVALID_PARAMS', 'Invalid box');
  const left = Math.max(area.x, Math.floor(box.x)), top = Math.max(area.y, Math.floor(box.y));
  const right = Math.min(area.x + area.width, Math.ceil(box.x + box.width)), bottom = Math.min(area.y + area.height, Math.ceil(box.y + box.height));
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}
export const boxBetween = (from, to, image) => clipBox({ x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) }, { x: 0, y: 0, ...image });
export const moveBox = (box, dx, dy, image) => ({ ...box, x: limit(box.x + dx, 0, image.width - box.width), y: limit(box.y + dy, 0, image.height - box.height) });
export const resizeBox = (box, dx, dy, image, smallest = 1) => ({ ...box, width: limit(box.width + dx, smallest, image.width - box.x), height: limit(box.height + dy, smallest, image.height - box.y) });
export function centeredBox(area, share) {
  const width = Math.max(MIN_CROP, Math.round(area.width * share)), height = Math.max(MIN_CROP, Math.round(area.height * share));
  return { x: area.x + Math.floor((area.width - width) / 2), y: area.y + Math.floor((area.height - height) / 2), width, height };
}
export const isCrop = (crop, image) => SIDES.every(side => Number.isInteger(crop?.[side])) && crop.x >= 0 && crop.y >= 0
  && crop.width >= MIN_CROP && crop.height >= MIN_CROP && crop.x + crop.width <= image.width && crop.y + crop.height <= image.height;

// ---- PNG ----
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PIXEL_CHUNKS = new Set(['IHDR', 'PLTE', 'tRNS', 'sRGB', 'gAMA', 'cHRM', 'cICP', 'sBIT', 'IDAT', 'IEND']);

function pngChunks(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), chunks = [];
  if (!SIGNATURE.every((value, i) => bytes[i] === value)) throw fail('SCREEN_INVALID', 'Not a PNG image');
  for (let at = SIGNATURE.length; at < bytes.length;) {
    if (at + 12 > bytes.length) throw fail('SCREEN_INVALID', 'Truncated PNG image');
    const length = view.getUint32(at), end = at + 12 + length;
    if (end > bytes.length) throw fail('SCREEN_INVALID', 'Truncated PNG image');
    chunks.push({ type: String.fromCharCode(...bytes.subarray(at + 4, at + 8)), length, start: at + 8 });
    at = end;
  }
  const [header] = chunks;
  if (header?.type !== 'IHDR' || header.length !== 13 || chunks.at(-1).type !== 'IEND') throw fail('SCREEN_INVALID', 'Incomplete PNG image');
  return { chunks, width: view.getUint32(header.start), height: view.getUint32(header.start + 4) };
}

function assertCroppedPng(bytes, crop, image) {
  if (!(bytes instanceof Uint8Array) || !isCrop(crop, image)) throw fail('INVALID_PARAMS', 'A PNG image and its crop are required');
  if (bytes.length > MAX_PNG_BYTES) throw fail('SCREEN_TOO_LARGE');
  const { chunks, width, height } = pngChunks(bytes);
  if (width !== crop.width || height !== crop.height) throw fail('SCREEN_INVALID', 'The image does not match its crop');
  if (!chunks.every(({ type }) => PIXEL_CHUNKS.has(type))) throw fail('SCREEN_INVALID', 'The image carries metadata');
}

// ---- capture ----
function isBlank(thumbnail) {
  if (thumbnail.isEmpty()) return true;
  const pixels = thumbnail.toBitmap();
  for (let i = 0; i < pixels.length; i += 4) if (pixels[i] || pixels[i + 1] || pixels[i + 2]) return false;
  return true;
}

// Under Wayland the person picks the screen in the system dialog, and the only source has no display id.
function sourceOf(sources, display) {
  const source = sources.find(({ display_id: id }) => id === String(display.id)) || (sources.length === 1 ? sources[0] : null);
  if (!source) throw fail(sources.length ? 'SCREEN_UNMATCHED' : 'SCREEN_UNAVAILABLE');
  return source;
}

const withTimeout = (work, ms) => {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(fail('SCREEN_UNAVAILABLE')), ms); });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
};

/**
 * ask() is reachable only from the main process (shortcut, tray, second launch): no method lets a page start a capture.
 * openWindow shows the main window and returns it; send(window, payload) reaches that window alone.
 */
export function createScreenAsk({ desktopCapturer, screen, screenAccess, openWindow, send, storeFor, createId = () => crypto.randomUUID() }) {
  let current = null, isCapturing = false;

  async function captureDisplay() {
    if (['denied', 'restricted'].includes(screenAccess())) throw fail('SCREEN_PERMISSION');
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()), { size, scaleFactor } = display;
    const thumbnailSize = { width: Math.round(size.width * scaleFactor), height: Math.round(size.height * scaleFactor) };
    const { thumbnail } = sourceOf(await desktopCapturer.getSources({ types: ['screen'], thumbnailSize }), display);
    if (isBlank(thumbnail)) throw fail('SCREEN_UNAVAILABLE');
    return new Uint8Array(thumbnail.toPNG());
  }

  function drop() {
    clearTimeout(current?.expiry);
    current = null;
  }
  function expire() {
    const { window, captureId } = current;
    drop();
    send(window, { type: 'expired', captureId });
  }
  function hold(png) {
    const { width, height } = pngChunks(png);
    current = { captureId: createId(), png, width, height, window: null, isAttaching: false, expiry: setTimeout(expire, CAPTURE_LIFETIME_MS) };
    current.expiry.unref?.();
  }
  // Also after a reload of the page, which has lost its overlay: the same capture is offered again.
  function present() {
    current.window = openWindow();
    send(current.window, { type: 'captured', captureId: current.captureId });
  }

  async function ask() {
    if (isCapturing) return;
    if (current) { present(); return; }
    isCapturing = true;
    try {
      hold(await withTimeout(captureDisplay(), PICKER_TIMEOUT_MS));
      present();
    } catch (error) {
      drop();
      send(openWindow(), { type: 'failed', code: String(error.code).startsWith('SCREEN_') ? error.code : 'SCREEN_UNAVAILABLE' });
    } finally { isCapturing = false; }
  }

  function captureFor(captureId, window) {
    if (!current || current.captureId !== captureId) throw fail('SCREEN_EXPIRED');
    if (current.window !== window) throw fail('FORBIDDEN_ORIGIN');
    return current;
  }

  async function attach({ captureId, projectId, crop, png }, window) {
    const capture = captureFor(captureId, window);
    if (capture.isAttaching) throw fail('SCREEN_BUSY');
    assertCroppedPng(png, crop, capture);
    capture.isAttaching = true;
    try {
      const store = await storeFor(projectId);
      if (current !== capture) throw fail('SCREEN_EXPIRED');
      const { top, rel, size } = store.put({ group: captureId, top: FILE_NAME, rel: FILE_NAME, bytes: png });
      drop();
      return { name: top, rel, isDir: false, files: 1, size, kind: 'image' };
    } finally { capture.isAttaching = false; }
  }

  const methods = {
    'screen.image': ({ captureId }, window) => { const { png, width, height } = captureFor(captureId, window); return { png, width, height }; },
    'screen.attach': attach,
    'screen.cancel': ({ captureId }, window) => {
      if (current?.captureId === captureId && current.window === window) drop();
      return true;
    },
  };
  return { ask, methods };
}
