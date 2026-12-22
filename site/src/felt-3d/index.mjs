import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { feltTexture } from "./cloth.mjs";
import { clamp, damping, mix, mulberry32, smoothstep } from "./maths.mjs";
import { createLoader } from "./loader.mjs";
import { createNavigation } from "./navigation.mjs";
import { SATS, createSat, createTurn } from "./sats.mjs";
import { createScenery } from "./scenery.mjs";

const root = document.documentElement;
const backdrop = document.querySelector(".backdrop");
const scene2d = document.querySelector(".backdrop-scene");
const touch = matchMedia("(pointer: coarse)").matches;
const light = touch || innerWidth < 700;

const FOV = 35;
const SAT_DISTANCE = 900;
const FOCUS_DISTANCE = 1500;
const CHAPTER_DISTANCE = 900;
const CAMERA_SHIFT = { x: 72, y: 40 };
const BACKDROP_SHIFT = 20;
const TEXT_SHIFT = 3;
const MIST = 0.86;
const IDLE_FPS = 30;
const TURN_PER_PX = 0.012;

// A software renderer blocks the page for over a second and drops frames, so it gets the still page.
function hasGpu() {
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl) return false;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return !/swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}

const INTRO_KEY = "bitcode-intro";
function isFirstVisit() {
  try {
    const seen = sessionStorage.getItem(INTRO_KEY);
    sessionStorage.setItem(INTRO_KEY, "seen");
    return !seen;
  } catch {
    return true;
  }
}

function createPath(count) {
  const stations = Array.from({ length: count + 2 }, (_, i) => new THREE.Vector3(Math.sin(i * 1.7) * 210, Math.cos(i * 1.3) * 60, -CHAPTER_DISTANCE * i));
  const course = new THREE.CatmullRomCurve3(stations);
  const focus = new THREE.CatmullRomCurve3(stations.map((point, i) => new THREE.Vector3(point.x + Math.sin(i * 2.3) * 120, point.y + Math.cos(i * 1.9) * 40 - 30, point.z - 1000)));
  const aim = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  return (along, position, rotation) => {
    const t = clamp(along / (count + 1), 0, 1);
    course.getPoint(t, position);
    focus.getPoint(t, aim);
    rotation.setFromRotationMatrix(matrix.lookAt(position, aim, THREE.Object3D.DEFAULT_UP));
  };
}

function start() {
  const canvas = document.createElement("canvas");
  const mist = document.createElement("div");
  canvas.className = "felt-canvas";
  mist.className = "felt-mist";
  backdrop.append(mist, canvas);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  let pixelRatio = Math.min(devicePixelRatio || 1, 1.5);
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog("#e6e4de", 900, 2600);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.environmentIntensity = 0.55;
  const camera = new THREE.PerspectiveCamera(FOV, 1, 10, 4200);
  const rig = new THREE.Group();
  const key = new THREE.DirectionalLight("#ffffff", 1.5);
  const rim = new THREE.DirectionalLight("#ffffff", 0.7);
  key.position.set(-220, 380, 520);
  rim.position.set(300, 160, -300);
  rig.add(key, key.target, rim, rim.target);
  scene.add(rig, new THREE.HemisphereLight("#ffffff", "#d8d6cf", 0.35));

  const wake = () => { lastActive = performance.now(); };
  const labels = JSON.parse(document.getElementById("site-data").textContent).ui;
  const navigation = createNavigation({ labels, onInput: wake });
  const { state, view, chapters } = navigation;
  const pathFrame = createPath(chapters.length);
  const textures = new THREE.LoadingManager();
  const texturesLoaded = new Promise((resolve) => { textures.onLoad = resolve; });
  const loader = new THREE.TextureLoader(textures);
  const clouds = [...document.querySelectorAll(".backdrop-cloud")].map((image) => {
    const map = loader.load(image.currentSrc || image.src);
    map.colorSpace = THREE.SRGBColorSpace;
    return { map, ratio: image.getAttribute("width") / image.getAttribute("height") };
  });
  const scenery = createScenery({ pathFrame, flights: chapters.length - 1, light, clouds });
  scene.add(scenery.group);

  const heads = SATS.map(({ id }) => document.querySelector(`#sat-${id} .sat-card-head`));
  const docks = chapters.findIndex(({ element }) => element.id === "sats");
  const cloth = feltTexture(mulberry32(3));
  const sats = SATS.map((spec, index) => {
    const sat = createSat(spec, light ? 18000 : 48000, cloth);
    rig.add(sat.root);
    return { ...sat, index, turn: createTurn(), x: 0, y: 0, size: 0, gazeX: 0, gazeY: 0, placed: false };
  });

  const size = { width: 0, height: 0 };
  const title = { left: 0, right: 0 };
  const pointer = { x: 0, y: 0, clientX: null, clientY: null, smoothX: 0, smoothY: 0 };
  let gutter = 0;
  let time = 0;
  let lastActive = 0;
  let lastFrame = 0;
  let frameId = 0;
  let running = false;

  function measure() {
    size.width = backdrop.clientWidth;
    size.height = backdrop.clientHeight;
    camera.aspect = size.width / size.height;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(size.width, size.height, false);
    navigation.measure();
    const heading = document.querySelector(".hero-copy");
    const inset = (heading.offsetWidth - Math.min(heading.offsetWidth, 680)) / 2;
    title.left = heading.offsetLeft + inset;
    title.right = size.width - title.left;
    const container = document.querySelector(".site-header .container");
    gutter = container.offsetLeft + parseFloat(getComputedStyle(container).paddingLeft);
  }

  // Screen positions, in px, of the Sat with this index.
  function heroPose(i) {
    const { width } = size;
    const height = view.height;
    if (width < 1000) {
      const cell = Math.min(width / 4.3, 150);
      return { x: width / 2 + (i - 1.5) * cell, y: height * (i % 2 ? 0.86 : 0.8), size: cell * 0.86 };
    }
    const flank = title.left;
    const [fx, fy, scale] = [[0.62, 0.7, 1], [0.6, 0.34, 0.92], [0.3, 0.72, 0.8], [0.3, 0.36, 0.78]][i];
    const left = i === 0 || i === 3;
    return { x: left ? flank * fx : width - flank * fx, y: height * fy, size: clamp(flank * 0.46, 90, 210) * scale };
  }
  function marginPose(i) {
    const left = i === 0 || i === 3;
    const room = gutter - (left ? 0 : 34);
    const satSize = Math.min(room * 0.62, 150);
    const y = view.height * [0.36, 0.3, 0.72, 0.78][i];
    if (satSize < 56) return { x: left ? -110 : size.width + 110, y, size: 90 };
    return { x: left ? gutter / 2 : size.width - 34 - room / 2, y, size: satSize };
  }
  function dockPose(i) {
    const box = heads[i].getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height * 0.54, size: Math.min(box.width, box.height) * 0.8 };
  }
  function closingPose(i, scroll) {
    const cell = Math.min(size.width / 4.3, view.height * 0.24, 230);
    return { x: size.width / 2 + (i - 1.5) * cell, y: view.footerTop - scroll - view.height * (i % 2 ? 0.2 : 0.25), size: cell * 0.8 };
  }
  const chapterPose = (chapter, i) => (chapter === 0 ? heroPose(i) : chapter === docks ? dockPose(i) : marginPose(i));

  // In flight the four gather in the middle of the screen, in a formation that changes every time.
  function flightPose(i, chapter, progress) {
    const reach = Math.min(size.width * 0.3, view.height * 0.34);
    const formation = chapter % 3;
    const turn = progress * Math.PI * (chapter % 2 ? -0.7 : 0.7);
    const angle = (i / 4) * Math.PI * 2 + (formation === 0 ? Math.PI / 4 : 0) + turn;
    const row = formation === 1;
    return {
      x: size.width / 2 + (row ? (i - 1.5) * reach * 0.86 : Math.cos(angle) * reach),
      y: view.height * 0.5 + (row ? Math.sin(i * 1.9 + progress * 5) * reach * 0.34 : Math.sin(angle) * reach * 0.72),
      size: reach * 0.62,
    };
  }
  function blend(a, b, t) {
    return { x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), size: mix(a.size, b.size, t) };
  }
  function targetPose(i, scroll) {
    const { chapter, flight, closing } = state;
    if (closing > 0) return blend(chapterPose(chapter, i), closingPose(i, scroll), smoothstep(0, 0.6, closing));
    if (!state.inFlight) return chapterPose(chapter, i);
    const between = blend(chapterPose(chapter, i), chapterPose(chapter + 1, i), smoothstep(0.35, 0.65, flight));
    const gather = smoothstep(0.1, 0.42, flight) * (1 - smoothstep(0.6, 0.95, flight));
    return blend(between, flightPose(i, chapter, flight), gather);
  }

  const spin = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, "YXZ");
  function placeSat(sat, scroll, delta, unitsPerPx) {
    const i = sat.index;
    const { chapter, flight, inFlight } = state;
    const goal = targetPose(i, scroll);
    const docked = !inFlight && chapter === docks;
    const share = sat.placed ? damping(docked ? 45 : 7.5 - i * 0.7, delta) : 1;
    sat.placed = true;
    const speedX = (goal.x - sat.x) * share;
    sat.x += speedX;
    sat.y += (goal.y - sat.y) * share;
    sat.size += (goal.size - sat.size) * share;

    const half = sat.size * 0.75;
    sat.root.visible = sat.x > -half && sat.x < size.width + half && sat.y > -half && sat.y < size.height + half;
    if (!sat.root.visible) return;
    const lookX = pointer.clientX === null ? pointer.smoothX : (pointer.clientX - sat.x) / (size.width * 0.5);
    const lookY = pointer.clientY === null ? pointer.smoothY : (pointer.clientY - sat.y) / (size.height * 0.5);
    const follow = damping(6, delta);
    sat.gazeX += (clamp(lookX, -1, 1) - sat.gazeX) * follow;
    sat.gazeY += (clamp(lookY, -1, 1) - sat.gazeY) * follow;

    const float = Math.sin(time * 1.3 + i * 1.9);
    const scale = (sat.size / sat.bodyUnits) * unitsPerPx;
    sat.root.position.set((sat.x - size.width / 2) * unitsPerPx, (size.height / 2 - sat.y) * unitsPerPx + float * 3.5 * scale, -SAT_DISTANCE);
    sat.root.scale.setScalar(scale);
    // Two Sats turn round on the way in and two on the way out, so that faces are always in sight.
    const turnStart = i % 2 ? 0.52 : 0.1;
    const somersault = inFlight ? smoothstep(turnStart, turnStart + 0.36, flight) * Math.PI * 2 * (i % 2 ? 1 : -1) : 0;
    const attention = sat.turn.resting ? 1 : 0;
    euler.set(sat.gazeY * 0.26 * attention, somersault + sat.gazeX * 0.42 * attention + clamp(speedX * 0.02, -0.4, 0.4), 0.05 * Math.sin(time * 0.9 + i) - clamp(speedX * 0.006, -0.25, 0.25));
    sat.turn.update(delta);
    sat.root.quaternion.copy(sat.turn.pose).multiply(spin.setFromEuler(euler));
    sat.setFace(time + i, { x: sat.gazeX, y: -sat.gazeY }, (sat.size / sat.bodyUnits) * pixelRatio);
  }

  const cameraShift = new THREE.Vector3();
  const lean = new THREE.Quaternion();
  function movePointer(delta) {
    // Without a pointer the camera drifts on its own.
    const goalX = touch ? Math.sin(time * 0.35) * 0.55 : pointer.x;
    const goalY = touch ? Math.cos(time * 0.27) * 0.4 : pointer.y;
    const share = damping(4, delta);
    pointer.smoothX += (goalX - pointer.smoothX) * share;
    pointer.smoothY += (goalY - pointer.smoothY) * share;
  }

  let leaning = null;
  function leanText() {
    if (touch) return;
    const current = state.inFlight ? null : chapters[state.chapter].element.querySelector(".hero-copy, .section-heading, .install-intro");
    if (leaning && leaning !== current) leaning.style.translate = "";
    leaning = current;
    if (current) current.style.translate = `${(-pointer.smoothX * TEXT_SHIFT).toFixed(2)}px ${(-pointer.smoothY * TEXT_SHIFT).toFixed(2)}px`;
  }

  function render(delta, now) {
    time += delta;
    const scroll = navigation.update(delta, now);
    movePointer(delta);
    leanText();
    const lift = state.inFlight ? smoothstep(0, 0.42, state.flight) * (1 - smoothstep(0.58, 1, state.flight)) : 0;
    const mistOf = (chapter) => (chapter ? MIST : 0);
    let haze = mix(mistOf(state.chapter), state.inFlight ? mistOf(state.chapter + 1) : mistOf(state.chapter), smoothstep(0.55, 0.9, state.flight));
    haze *= 1 - lift * 0.94;
    if (intro) haze = mix(1, haze, smoothstep(0.3, 0.8, introThrough));
    mist.style.opacity = haze.toFixed(3);
    // Over the closing hills the mist leaves together with the last lines of text.
    mist.style.transform = state.closing ? `translate3d(0, ${(chapters.at(-1).end - scroll).toFixed(1)}px, 0)` : "";

    const sceneWidth = Math.max(size.width, size.height);
    const sceneHeight = (sceneWidth * 16) / 9;
    const top = Math.min(0, 0.82 * size.height - 0.405 * sceneHeight);
    const travelled = clamp(state.along / (chapters.length - 1 + 0.9), 0, 1);
    const shiftX = pointer.smoothX * BACKDROP_SHIFT;
    const shiftY = mix(top, size.height - sceneHeight, travelled) + pointer.smoothY * BACKDROP_SHIFT * 0.6;
    const middle = size.height / 2 - shiftY;
    scene2d.style.transformOrigin = `50% ${middle.toFixed(1)}px`;
    scene2d.style.transform = `translate3d(${shiftX.toFixed(2)}px, ${shiftY.toFixed(2)}px, 0) scale(${(1.05 + lift * 0.05).toFixed(4)})`;

    pathFrame(state.along, rig.position, rig.quaternion);
    cameraShift.set(pointer.smoothX * CAMERA_SHIFT.x, -pointer.smoothY * CAMERA_SHIFT.y, 0);
    lean.setFromEuler(euler.set(-cameraShift.y / FOCUS_DISTANCE, cameraShift.x / FOCUS_DISTANCE, 0));
    camera.quaternion.copy(rig.quaternion).multiply(lean);
    cameraShift.applyQuaternion(rig.quaternion);
    camera.position.copy(rig.position).add(cameraShift);
    // The Sats keep to their places beside the text, so they follow most of the camera's shift.
    rig.position.addScaledVector(cameraShift, 0.8);
    rig.quaternion.slerp(camera.quaternion, 0.8);

    const unitsPerPx = (2 * SAT_DISTANCE * Math.tan((FOV * Math.PI) / 360)) / size.height;
    playIntro(delta, scroll, unitsPerPx);
    key.position.set(-220 + pointer.smoothX * 260, 380 - pointer.smoothY * 160, 520);
    if (!intro || introThrough > 0.5) for (const sat of sats) placeSat(sat, scroll, delta, unitsPerPx);
    scenery.update(state.along, lift, time, camera);
    renderer.render(scene, camera);
  }

  // The loader: white mist all round, the b in front, the page still far away behind it.
  const cover = document.querySelector(".intro");
  const pageParts = [document.querySelector(".site-header"), document.querySelector("main")];
  let intro = null;
  let introThrough = 0;
  function startIntro() {
    if (!cover?.isConnected || getComputedStyle(cover).visibility === "hidden") return;
    intro = createLoader({ first: isFirstVisit(), fibres: light ? 1800 : 5000 });
    rig.add(intro.group);
    for (const sat of sats) {
      sat.root.visible = false;
      Object.assign(sat, { placed: true, x: size.width / 2, y: view.height / 2, size: 0 });
    }
    root.classList.add("felt-intro");
    const hurry = () => intro?.hurry();
    for (const type of ["wheel", "keydown", "pointerdown"]) addEventListener(type, hurry, { passive: true, once: true });
  }
  function playIntro(delta, scroll, unitsPerPx) {
    if (!intro) return;
    const { through, standing, floor } = intro.update(delta, time, {
      width: size.width, height: view.height, distance: SAT_DISTANCE, unitsPerPx, devicePxPerUnit: pixelRatio / unitsPerPx,
    });
    introThrough = through;
    intro.group.position.y += ((size.height - view.height) / 2) * unitsPerPx * (1 - through);
    cover.style.setProperty("--floor", `${floor.toFixed(1)}px`);
    cover.style.setProperty("--weight", (0.25 + 0.75 * standing).toFixed(3));
    cover.style.opacity = (1 - smoothstep(0, 0.25, through)).toFixed(3);
    const near = smoothstep(0.66, 1, through);
    const [header, main] = pageParts;
    header.style.opacity = main.style.opacity = near.toFixed(3);
    main.style.transformOrigin = `50% ${(scroll + view.height / 2 - main.offsetTop).toFixed(1)}px`;
    main.style.transform = `scale(${mix(0.72, 1, near).toFixed(4)})`;
    if (intro.done) endIntro();
  }
  function endIntro() {
    if (!intro) return;
    intro.dispose();
    intro = null;
    cover.remove();
    root.classList.remove("felt-intro");
    for (const part of pageParts) part.style.opacity = part.style.transform = part.style.transformOrigin = "";
  }
  async function warmUp() {
    await Promise.all([renderer.compileAsync(scene, camera), texturesLoaded, document.fonts.ready, document.querySelector(".backdrop-picture").decode().catch(() => {})]);
    // One small draw of the whole world uploads its geometry before the camera gets there.
    const target = new THREE.WebGLRenderTarget(8, 8);
    const hidden = [];
    scene.traverse((object) => {
      object.userData.culled = object.frustumCulled;
      object.frustumCulled = false;
      if (!object.visible) hidden.push(object);
    });
    for (const object of hidden) object.visible = true;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    for (const object of hidden) object.visible = false;
    scene.traverse((object) => { object.frustumCulled = object.userData.culled; });
    target.dispose();
    intro?.ready();
  }

  // Slow devices get fewer pixels before they get fewer frames.
  let slowFrames = 0;
  function watchSpeed(gap) {
    slowFrames = gap > 26 && gap < 200 ? slowFrames + 1 : Math.max(0, slowFrames - 2);
    if (slowFrames < 45 || pixelRatio <= 0.8) return;
    slowFrames = 0;
    pixelRatio = Math.max(0.8, pixelRatio * 0.8);
    measure();
  }

  function frame(now) {
    frameId = requestAnimationFrame(frame);
    const gap = now - lastFrame;
    const busy = intro || navigation.moving || state.inFlight || now - lastActive < 1500;
    if (!busy && gap < 1000 / IDLE_FPS - 3) return;
    if (busy) watchSpeed(gap);
    lastFrame = now;
    render(Math.min(gap / 1000, 0.05), now);
  }
  function resume() {
    if (!running || document.hidden || frameId) return;
    lastFrame = performance.now();
    frameId = requestAnimationFrame(frame);
  }
  function suspend() {
    cancelAnimationFrame(frameId);
    frameId = 0;
  }
  function enable() {
    if (running) return;
    running = true;
    navigation.enable();
    measure();
    resume();
  }
  function disable() {
    if (!running) return;
    running = false;
    endIntro();
    suspend();
    navigation.disable();
    scene2d.style.transform = scene2d.style.transformOrigin = "";
    if (leaning) leaning.style.translate = "";
  }
  const sync = () => (root.dataset.motion === "paused" ? disable() : enable());

  heads.forEach((head, i) => {
    const { turn } = sats[i];
    let last = null;
    head.addEventListener("pointerdown", (event) => {
      if (!running || event.button) return;
      last = { x: event.clientX, y: event.clientY, time: event.timeStamp };
      head.setPointerCapture(event.pointerId);
      head.dataset.held = "";
      turn.grab();
      wake();
    });
    head.addEventListener("pointermove", (event) => {
      if (!last) return;
      turn.drag((event.clientX - last.x) * TURN_PER_PX, (event.clientY - last.y) * TURN_PER_PX, (event.timeStamp - last.time) / 1000);
      last = { x: event.clientX, y: event.clientY, time: event.timeStamp };
      wake();
    });
    const drop = (event) => {
      if (!last) return;
      turn.release(event.timeStamp - last.time > 90);
      last = null;
      delete head.dataset.held;
    };
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) head.addEventListener(type, drop);
    // Two fingers sideways on a trackpad turn the Sat; up and down still travel through the page.
    head.addEventListener("wheel", (event) => {
      if (!running || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      event.preventDefault();
      turn.drag(-event.deltaX * TURN_PER_PX * 0.5, 0, 0);
      wake();
    }, { passive: false });
  });

  addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    pointer.clientX = event.clientX;
    pointer.clientY = event.clientY;
    pointer.x = clamp((event.clientX / size.width) * 2 - 1, -1, 1);
    pointer.y = clamp((event.clientY / view.height) * 2 - 1, -1, 1);
    wake();
  }, { passive: true });
  root.addEventListener("pointerleave", () => {
    pointer.x = pointer.y = 0;
    pointer.clientX = pointer.clientY = null;
  });
  addEventListener("scroll", wake, { passive: true });
  let resizeTimer = 0;
  const onResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => running && measure(), 100);
  };
  addEventListener("resize", onResize);
  new ResizeObserver(onResize).observe(document.querySelector("main"));
  document.addEventListener("visibilitychange", () => (document.hidden ? suspend() : resume()));
  new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ["data-motion"] });
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    disable();
  });

  if (root.dataset.motion !== "paused") {
    measure();
    startIntro();
  }
  sync();
  warmUp();
  return { state, view, chapters, sats, travelTo: navigation.travelTo, get running() { return running; }, get pixelRatio() { return pixelRatio; }, info: renderer.info };
}

const flatIntro = () => root.classList.add("intro-flat");
if (navigator.connection?.saveData || !hasGpu()) flatIntro();
else {
  try {
    window.feltWorld = start();
  } catch (error) {
    root.classList.remove("felt-3d", "felt-intro");
    flatIntro();
    document.querySelectorAll(".felt-canvas, .felt-mist").forEach((node) => node.remove());
    console.info("The 3D world is off:", error.message);
  }
}
