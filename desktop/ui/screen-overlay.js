// "Ask about the screen": the capture is cropped and covered here, and only the result leaves this window.
import { MAX_PNG_BYTES, MIN_CROP, boxBetween, centeredBox, isCrop, moveBox, resizeBox } from '../core/screen-ask.mjs';
import { t, errorText } from './i18n.js';
import { addAttachments } from './attachments.js';
import { $, api, fill, fmt, guard, h, isDialogOpen, toast } from './dom.js';
import { closeDialog, removeAfterClose } from './kit/overlays.js';
import { renderShell } from './shell.js';
import { S } from './state.js';

const TOOLS = ['crop', 'redaction', 'highlight'];
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const KEY_STEP = 10;
const SMALLEST_DRAG = 3;
const COVER = '#000', HIGHLIGHT = '#f7931a';

let open = null; // the overlay on screen, at most one
let expectedId = null; // the last capture announced: an older one that arrives late is ignored

const chatModel = () => S.session?.satModels?.[S.agent] || S.settings?.satModels?.[S.agent] || S.session?.model || S.newModel || S.settings?.model;
const lineWidth = ({ width, height }) => Math.max(3, Math.round(Math.max(width, height) / 600));

async function composePng({ bitmap, boxes }) {
  const [crop] = boxes.crop, canvas = new OffscreenCanvas(crop.width, crop.height);
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  context.drawImage(bitmap, -crop.x, -crop.y);
  context.strokeStyle = HIGHLIGHT; context.lineWidth = lineWidth(bitmap);
  for (const box of boxes.highlight) context.strokeRect(box.x - crop.x, box.y - crop.y, box.width, box.height);
  // Covers come last, so nothing is ever drawn over them.
  context.fillStyle = COVER;
  for (const box of boxes.redaction) context.fillRect(box.x - crop.x, box.y - crop.y, box.width, box.height);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}

function showOverlay(captureId, bitmap) {
  const image = { width: bitmap.width, height: bitmap.height };
  const boxes = { crop: [], redaction: [], highlight: [] };
  let tool = 'crop', draft = null, dragFrom = null, isAttaching = false, isAttached = false, isClosed = false;

  const canvas = h('canvas', { 'aria-hidden': 'true' }), layer = h('div', { class: 'sa-layer', 'aria-hidden': 'true' });
  const stage = h('div', { class: 'sa-stage', tabindex: 0, role: 'group', autofocus: true, 'aria-label': t('sa_stage'), 'aria-describedby': 'sa-keys' }, canvas, layer);
  const area = h('div', { class: 'sa-area' }, stage);
  const tools = TOOLS.map(name => h('button', { type: 'button', 'data-tool': name, onClick: () => { tool = name; draw(); stage.focus(); } }, t(`sa_${name}`)));
  const removeLast = h('button', { type: 'button', class: 'btn sm', onClick: () => { boxes[tool].pop(); draw(); stage.focus(); } }, t('sa_removeLast'));
  const status = h('p', { class: 'sa-status num', role: 'status' }), problem = h('p', { class: 'sa-problem', role: 'alert' }), modelNote = h('p', { class: 'status' });
  const confirm = h('button', { type: 'button', class: 'btn primary', onClick: () => attach() }, t('sa_attach'));
  const dialog = h('dialog', { class: 'screenask', 'aria-labelledby': 'sa-title', 'aria-describedby': 'sa-lead', onKeydown: onKey },
    h('header', {}, h('div', {}, h('h2', { id: 'sa-title' }, t('sa_title')), h('p', { id: 'sa-lead', class: 'status' }, t('sa_lead'))),
      h('div', { class: 'seg', role: 'group', 'aria-label': t('sa_tools') }, tools), removeLast),
    area,
    h('footer', {}, h('div', { class: 'sa-notes' }, status, problem, modelNote, h('p', { id: 'sa-keys', class: 'status' }, t('sa_keys'))),
      h('button', { type: 'button', class: 'btn', onClick: () => closeDialog(dialog) }, t('cancel')), confirm));

  const smallest = () => (tool === 'crop' ? MIN_CROP : 1);
  const place = (box, kind) => h('div', { class: `sa-box ${kind}`, style: `left:${100 * box.x / image.width}%;top:${100 * box.y / image.height}%;width:${100 * box.width / image.width}%;height:${100 * box.height / image.height}%` });
  const shown = kind => [...(draft && tool === kind && kind === 'crop' ? [] : boxes[kind]), ...(draft && tool === kind ? [draft] : [])];

  function draw() {
    const [crop] = boxes.crop;
    fill(layer, TOOLS.toReversed().map(kind => shown(kind).map(box => place(box, kind))));
    for (const button of tools) { const isOn = button.dataset.tool === tool; button.classList.toggle('on', isOn); button.setAttribute('aria-pressed', String(isOn)); }
    removeLast.disabled = isAttaching || !boxes[tool].length;
    confirm.disabled = isAttaching || !crop;
    confirm.setAttribute('aria-busy', String(isAttaching));
    fill(status, crop ? fmt('sa_size', { width: crop.width, height: crop.height, covers: boxes.redaction.length }) : t('sa_noCrop'));
  }
  const explain = text => fill(problem, text);

  // The picture is scaled once for the window it is shown in; boxes are placed in percent above it.
  function drawPicture() {
    if (isClosed) return;
    const scale = Math.min(area.clientWidth / image.width, area.clientHeight / image.height, 1);
    const width = Math.max(1, Math.floor(image.width * scale)), height = Math.max(1, Math.floor(image.height * scale));
    stage.style.width = `${width}px`; stage.style.height = `${height}px`;
    canvas.width = Math.min(image.width, Math.round(width * devicePixelRatio)); canvas.height = Math.min(image.height, Math.round(height * devicePixelRatio));
    const context = canvas.getContext('2d', { alpha: false });
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  }
  const resizeObserver = new ResizeObserver(drawPicture);

  const pointOf = event => {
    const bounds = stage.getBoundingClientRect(), along = (at, size, pixels) => Math.min(pixels, Math.max(0, Math.round(at / size * pixels)));
    return { x: along(event.clientX - bounds.left, bounds.width, image.width), y: along(event.clientY - bounds.top, bounds.height, image.height) };
  };
  function keep(box) {
    if (tool === 'crop') boxes.crop = [box]; else boxes[tool].push(box);
  }
  stage.addEventListener('pointerdown', event => {
    if (event.button !== 0 || isAttaching) return;
    stage.setPointerCapture(event.pointerId);
    dragFrom = pointOf(event); draft = null; explain('');
  });
  stage.addEventListener('pointermove', event => {
    if (!dragFrom) return;
    draft = boxBetween(dragFrom, pointOf(event), image);
    draw();
  });
  function endDrag(isKept) {
    if (!dragFrom) return;
    const box = draft; dragFrom = null; draft = null;
    if (isKept && box && box.width >= SMALLEST_DRAG && box.height >= SMALLEST_DRAG) {
      if (tool !== 'crop' || isCrop(box, image)) keep(box); else explain(fmt('sa_tooSmall', { min: MIN_CROP }));
    }
    draw();
  }
  stage.addEventListener('pointerup', () => endDrag(true));
  stage.addEventListener('pointercancel', () => endDrag(false));

  function addBox() {
    if (tool === 'crop') { if (!boxes.crop.length) keep(centeredBox({ x: 0, y: 0, ...image }, .5)); return; }
    keep(centeredBox(boxes.crop[0] || { x: 0, y: 0, ...image }, .25));
  }
  function onStageKey(event) {
    const arrow = ARROWS[event.key], list = boxes[tool];
    if (!arrow && ![' ', 'Delete', 'Backspace'].includes(event.key)) return;
    event.preventDefault(); explain('');
    if (event.key === ' ') addBox();
    else if (!arrow) list.pop();
    else if (!list.length) addBox();
    else {
      const step = event.ctrlKey || event.metaKey ? 1 : KEY_STEP, dx = arrow[0] * step, dy = arrow[1] * step;
      list.push(event.shiftKey ? resizeBox(list.pop(), dx, dy, image, smallest()) : moveBox(list.pop(), dx, dy, image));
    }
    draw();
  }
  function onKey(event) {
    event.stopPropagation(); // the shortcuts of the page behind must not run
    if (isAttaching) return;
    if (event.key === 'Enter' && event.target.tagName !== 'BUTTON') { event.preventDefault(); attach(); }
    else if (event.target === stage) onStageKey(event);
  }

  async function attach() {
    if (isAttaching || !boxes.crop.length || dragFrom) return;
    const { projectId } = S;
    if (!projectId) return explain(t('noProject'));
    isAttaching = true; explain(''); draw();
    try {
      const png = await composePng({ bitmap, boxes });
      if (isClosed) return;
      if (png.length > MAX_PNG_BYTES) throw Object.assign(new Error(), { code: 'SCREEN_TOO_LARGE' });
      const item = await api('screen.attach', { captureId, projectId, crop: boxes.crop[0], png });
      if (isClosed || S.projectId !== projectId) { await api('attach.remove', { projectId, top: item.name }); closeDialog(dialog); return; }
      isAttached = true;
      closeDialog(dialog);
      S.view = 'chat'; addAttachments([item]); renderShell();
      setTimeout(() => $('prompt')?.focus(), 0);
    } catch (error) {
      if (!isClosed) explain(errorText(error));
    } finally { isAttaching = false; if (!isClosed) draw(); }
  }

  function release() {
    isClosed = true;
    if (open?.captureId === captureId) open = null;
    resizeObserver.disconnect(); bitmap.close(); canvas.width = canvas.height = 0;
    if (!isAttached) api('screen.cancel', { captureId }).catch(() => {});
  }
  removeAfterClose(dialog, release);
  document.body.append(dialog);
  dialog.showModal();
  resizeObserver.observe(area);
  draw();
  api('model.describe', { spec: chatModel() || null })
    .then(({ spec, acceptsImages }) => { if (acceptsImages === false) fill(modelNote, fmt('sa_noImages', { model: spec })); }).catch(() => {});
  open = { captureId, close: () => closeDialog(dialog) };
}

async function load(captureId) {
  if (open?.captureId === captureId || expectedId === captureId) return;
  // Attaching shows the chat, so an open question about another page keeps its place.
  if (!open && isDialogOpen()) { await api('screen.cancel', { captureId }); return toast(t('sa_busy'), true); }
  expectedId = captureId; open?.close();
  try {
    const { png } = await api('screen.image', { captureId });
    const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }));
    if (expectedId === captureId) showOverlay(captureId, bitmap); else bitmap.close();
  } catch (error) {
    await api('screen.cancel', { captureId }).catch(() => {});
    throw error;
  } finally { if (expectedId === captureId) expectedId = null; }
}

export const receiveScreen = guard(async ({ type, captureId, code }) => {
  if (type === 'captured') return load(captureId);
  if (type === 'failed') return toast(errorText({ code }), true);
  if (expectedId === captureId) expectedId = null;
  if (open?.captureId === captureId) { open.close(); toast(errorText({ code: 'SCREEN_EXPIRED' }), true); }
});
