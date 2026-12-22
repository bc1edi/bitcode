import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { createFelt } from "./felt.mjs";

// Page background with the four 3D Sats. They live outside the reading column:
// in the hero flanks first, then in the side gutters, where the Sat of the
// current section comes into focus and the others step back into a blurred layer.
// On narrow screens they only peek in from the edges, blurred, eyes in the padding.
// Body and eye construction mirrors the 3D Sats logo in brand/logo. The Sats are made of
// tennis-ball felt: real fibres on the sharp ones, a matte cloth on the blurred layers.

export const SATS = [
  { id: "node", color: "#3297ff", shape: "circle" },
  { id: "script", color: "#f7931a", shape: "square" },
  { id: "hash", color: "#b6f500", shape: "hex" },
  { id: "merkle", color: "#c96bff", shape: "diamond" },
];

const BEVEL_SIZE = 7;
const BEVEL_THICKNESS = 11;
const CORE_DEPTH = 8;
const FRONT_Z = CORE_DEPTH / 2 + BEVEL_THICKNESS;
const BODY_UNITS = 92;
const EYE_INK = "#0b0e11";
// The solid under the felt is thinner by this much, so the fibres end where the smooth body did.
const FELT_INSET = 1.2;
const FELT_FIBRES = 32000;
const FELT_FIBRES_PHONE = 12000;
const EYE = { x: 13, y: 2, width: 12, height: 22 };
const LOOP_SECONDS = 8;
const TAU = Math.PI * 2;

const POLYGONS = {
  hex: { points: [[50, 12], [85, 32], [85, 72], [50, 92], [15, 72], [15, 32]], stroke: 8 },
  diamond: { points: [[50, 10], [90, 52], [50, 94], [10, 52]], stroke: 10 },
};
const toLocal = ([x, y]) => [x - 50, 52 - y];

function insetConvexPolygon(points, distance) {
  const count = points.length;
  const lines = points.map((p, i) => {
    const q = points[(i + 1) % count];
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const len = Math.hypot(dx, dy);
    return { p: [p[0] - (dy / len) * distance, p[1] + (dx / len) * distance], d: [dx, dy] };
  });
  return lines.map((line, i) => {
    const prev = lines[(i - 1 + count) % count];
    const cross = prev.d[0] * line.d[1] - prev.d[1] * line.d[0];
    const t = ((line.p[0] - prev.p[0]) * line.d[1] - (line.p[1] - prev.p[1]) * line.d[0]) / cross;
    return [prev.p[0] + prev.d[0] * t, prev.p[1] + prev.d[1] * t];
  });
}

function roundedPolygonShape(points, radius) {
  const shape = new THREE.Shape();
  const count = points.length;
  points.forEach((corner, i) => {
    const toward = (to) => {
      const len = Math.hypot(to[0] - corner[0], to[1] - corner[1]);
      const r = Math.min(radius, len / 2);
      return [corner[0] + ((to[0] - corner[0]) / len) * r, corner[1] + ((to[1] - corner[1]) / len) * r];
    };
    const entry = toward(points[(i - 1 + count) % count]);
    const exit = toward(points[(i + 1) % count]);
    if (i === 0) shape.moveTo(...entry);
    else shape.lineTo(...entry);
    shape.quadraticCurveTo(corner[0], corner[1], ...exit);
  });
  shape.closePath();
  return shape;
}

function counterClockwise(points) {
  const area = points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length];
    return sum + p[0] * q[1] - q[0] * p[1];
  }, 0);
  return area < 0 ? [...points].reverse() : points;
}

function bodyShape(kind) {
  if (kind === "circle") {
    const shape = new THREE.Shape();
    shape.absarc(0, 0, 38 - BEVEL_SIZE, 0, TAU, false);
    return shape;
  }
  if (kind === "square") {
    const half = 36 - BEVEL_SIZE;
    return roundedPolygonShape([[-half, -half], [half, -half], [half, half], [-half, half]], 18 - BEVEL_SIZE);
  }
  const { points, stroke } = POLYGONS[kind];
  const core = insetConvexPolygon(counterClockwise(points.map(toLocal)), BEVEL_SIZE - stroke / 2);
  return roundedPolygonShape(core, 6);
}

// Lighter than the logo export (72 curve / 14 bevel segments): a background Sat
// is at most ~180 CSS px wide, where the extra facets are invisible.
function bodyGeometry(kind, { detail = 1, inset = 0 } = {}) {
  const extruded = new THREE.ExtrudeGeometry(bodyShape(kind), {
    depth: CORE_DEPTH,
    bevelEnabled: true,
    bevelThickness: BEVEL_THICKNESS - inset,
    bevelSize: BEVEL_SIZE - inset,
    bevelSegments: detail < 1 ? 3 : 6,
    curveSegments: detail < 1 ? 12 : 28,
  }).translate(0, 0, -CORE_DEPTH / 2);
  // Cloth shows no facets: share the vertices, so that the normals run smoothly over the rim.
  extruded.deleteAttribute("uv");
  extruded.deleteAttribute("normal");
  const geometry = mergeVertices(extruded, 1e-3);
  extruded.dispose();
  geometry.computeVertexNormals();
  const { position, normal } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const z = position.getZ(i);
    if (Math.abs(z) > FRONT_Z - inset - 1e-3) normal.setXYZ(i, 0, 0, Math.sign(z));
  }
  return geometry;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Smooth seeded wander in [-1, 1]: three incommensurate sines, so paths never repeat visibly.
function waveParams(random, speed = 1) {
  return [0.62, 0.28, 0.1].map((weight, k) => ({
    weight,
    freq: speed * [0.09, 0.21, 0.47][k] * (1 + random() * 0.6),
    phase: random() * TAU,
  }));
}
const wave = (params, t) => params.reduce((sum, p) => sum + p.weight * Math.sin(p.freq * t + p.phase), 0);

const CHARACTER = {
  node: { phase: 0.0, blinks: [1.1, 5.4], damping: 0.5 },
  script: { phase: 0.18, blinks: [2.5, 2.78], damping: 0.38 },
  hash: { phase: 0.41, blinks: [3.9, 7.3], damping: 0.62 },
  merkle: { phase: 0.63, blinks: [0.4, 6.1, 6.38], damping: 0.45 },
};

// Hero flanks: fx 0 = outer page edge, 1 = edge of the hero copy; fy over the hero height.
const HERO_POSE = {
  node: { side: -1, fx: 0.5, fy: 0.74, size: 0.86, focus: 1 },
  merkle: { side: -1, fx: 0.28, fy: 0.3, size: 0.6, focus: 0 },
  script: { side: 1, fx: 0.52, fy: 0.36, size: 0.94, focus: 1 },
  hash: { side: 1, fx: 0.22, fy: 0.82, size: 0.64, focus: 0 },
};
// Gutters: fy over the viewport height below the header.
const NARROW_POSE = {
  node: { side: -1, line: "last" },
  script: { side: 1, line: "first" },
};
const LANE_POSE = {
  node: { side: -1, fy: 0.3 },
  merkle: { side: -1, fy: 0.78 },
  script: { side: 1, fy: 0.24 },
  hash: { side: 1, fy: 0.7 },
};

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const loopDistance = (a, b) => {
  const d = Math.abs(a - b) % LOOP_SECONDS;
  return Math.min(d, LOOP_SECONDS - d);
};
const blinkClosure = (t, blinks) => blinks.reduce((c, at) => Math.max(c, smoothstep(0.13, 0, loopDistance(t, at))), 0);

function createLayer(canvas, pixelRatio, antialias = pixelRatio >= 1) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias, alpha: true, powerPreference: "low-power" });
  // Reading shader logs back stalls the page for tens of ms on phones.
  renderer.debug.checkShaderErrors = false;
  renderer.setPixelRatio(pixelRatio);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.environmentIntensity = 0.5;
  const key = new THREE.DirectionalLight("#ffffff", 1.35);
  key.position.set(-220, 380, 520);
  const rim = new THREE.DirectionalLight("#ffffff", 0.7);
  rim.position.set(300, 160, -300);
  scene.add(key, rim, new THREE.HemisphereLight("#ffffff", "#d8d6cf", 0.25));
  const camera = new THREE.PerspectiveCamera(16, 1, 10, 20000);
  return { renderer, scene, camera, canvas };
}

// With felt, the body is the undercoat between the fibres; without, it is the cloth itself.
function createView(spec, geometry, eyeGeometry, felt = null) {
  const bodyColor = new THREE.Color(spec.color).multiplyScalar(felt ? 0.82 : 1);
  const bodyMaterial = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 1, transparent: true });
  const eyeMaterial = new THREE.MeshPhysicalMaterial({ color: EYE_INK, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.08, transparent: true });
  const root = new THREE.Group();
  const bob = new THREE.Group();
  root.add(bob);
  bob.add(new THREE.Mesh(geometry, bodyMaterial));
  if (felt) bob.add(felt.mesh);
  const eyes = new THREE.Group();
  eyes.position.set(0, EYE.y, FRONT_Z - 0.4);
  bob.add(eyes);
  for (const x of [-EYE.x, EYE.x]) {
    const eye = new THREE.Mesh(eyeGeometry, eyeMaterial);
    eye.position.x = x;
    eye.scale.z = 0.42;
    eyes.add(eye);
  }
  const dyes = [
    { material: bodyMaterial, color: bodyColor.clone(), fade: 1 },
    { material: eyeMaterial, color: new THREE.Color(EYE_INK), fade: 0.9 },
  ];
  if (felt) dyes.push({ material: felt.material, color: new THREE.Color(spec.color), fade: 1 });
  return { root, bob, eyes, felt, dyes };
}

function springStep(state, key, target, delta, stiffness, damping) {
  const velocityKey = key + "V";
  const accel = stiffness * (target - state[key]) - 2 * Math.sqrt(stiffness) * damping * state[velocityKey];
  state[velocityKey] += accel * delta;
  state[key] += state[velocityKey] * delta;
}

export function createSatsBackground(container, userOptions = {}) {
  const options = {
    contentSelector: ".site-header .container",
    headerSelector: ".site-header",
    heroSelector: ".hero",
    heroCopySelector: ".hero-copy",
    heroTitleSelector: ".hero h1",
    sectionSelector: "[data-sats-host]",
    dockSelector: "[data-sats-dock]",
    textSelector: "main",
    footerSelector: "body > :is(footer, .site-preferences)",
    boxSelector: "main :is(pre, figure, img, video, table, button, .button, input, [class*='card'], .terminal)",
    mode: "crowd",
    seed: 21,
    overlayZ: 5,
    avoidSelector: "[data-sats-avoid]",
    maxPixelRatio: 1.5,
    farPixelRatio: 0.5,
    midPixelRatio: 0.75,
    idleFps: 30,
    // Content that moves on its own while the page scrolls (sticky stages, tracks):
    // its reading boxes are read every frame instead of cached.
    liveSelector: "[data-sats-live]",
    liveBoxSelector: ".section-heading > *, .story-card, .cap-deck-controls, [data-rail] > *",
    // Vertical scroll consumed by a pinned horizontal track: {x, y} in px.
    scrollOffset: null,
    ...userOptions,
  };

  const far = document.createElement("canvas");
  const near = document.createElement("canvas");
  for (const canvas of [far, near]) {
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none";
  }
  // Phones: no CSS blur (a full-screen filter is the most expensive thing on a
  // phone GPU); the far layer is drawn at low resolution and pale instead.
  const phone = innerWidth < 700;
  far.style.filter = phone ? "none" : "blur(var(--sats-far-blur, 6px))";
  far.style.opacity = "var(--sats-far-opacity, .5)";
  container.append(far);
  // Phones get a middle depth: nearer crowd members, faster parallax.
  // It sits behind the content like the far layer, so text always stays on top.
  const midCanvas = phone ? document.createElement("canvas") : null;
  if (midCanvas) {
    midCanvas.setAttribute("aria-hidden", "true");
    midCanvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none";
    midCanvas.style.filter = "none";
    midCanvas.style.opacity = "var(--sats-mid-opacity, .55)";
    container.append(midCanvas);
  }
  // The sharp layer sits above page content (below the sticky header) so a Sat can
  // land on a card. Sharp Sats are only ever placed where there is no text.
  const overlay = document.createElement("div");
  overlay.className = "sats-bg-overlay";
  overlay.setAttribute("aria-hidden", "true");
  overlay.style.cssText = "position:fixed;inset:0;pointer-events:none;contain:strict;z-index:" + options.overlayZ;
  overlay.append(near);
  container.after(overlay);
  // Glued layers (phones): the canvases are page-positioned and moved to the
  // scroll position in the same frame they are drawn, so between two frames the
  // compositor scrolls them together with the text. Sats on posts never lag or
  // jitter against the content. Taller than the viewport by an overscan band.
  const glued = phone;
  const frameBox = { h: innerHeight, over: 0, off: 0, top: 0 };
  if (glued) {
    for (const el of [container, overlay]) {
      el.style.position = "absolute";
      el.style.inset = "auto";
      el.style.left = "0";
      el.style.top = "0";
      el.style.width = "100%";
      el.style.willChange = "transform";
    }
  }

  const layers = {
    near: createLayer(near, Math.min(devicePixelRatio || 1, options.maxPixelRatio)),
    // Without the CSS blur the low-resolution phone layers need MSAA (cheap at this size).
    far: createLayer(far, options.farPixelRatio, phone || undefined),
  };
  if (midCanvas) layers.mid = createLayer(midCanvas, options.midPixelRatio, true);

  const roam = options.mode === "roam" || options.mode === "mix";
  const crowdOn = options.mode === "crowd" || options.mode === "mix";
  const random = mulberry32(options.seed);
  const runtimeRandom = mulberry32(options.seed * 7 + 3);
  const eyeGeometry = new THREE.CapsuleGeometry(6, 10, 6, 16);
  const sats = SATS.map((spec) => {
    const geometry = bodyGeometry(spec.shape, { detail: 0.5 });
    const undercoat = bodyGeometry(spec.shape, { inset: FELT_INSET });
    const felt = createFelt(undercoat, spec.color, { count: phone ? FELT_FIBRES_PHONE : FELT_FIBRES, random: mulberry32(options.seed) });
    const nearView = createView(spec, undercoat, eyeGeometry, felt);
    const farView = createView(spec, geometry, eyeGeometry);
    layers.near.scene.add(nearView.root);
    layers.far.scene.add(farView.root);
    return {
      spec, geometry, undercoat, nearView, farView, character: CHARACTER[spec.id],
      motion: { x: 0, xV: 0, y: 0, yV: 0, size: 0, sizeV: 0, focus: 0, focusV: 0, presence: 0, presenceV: 0, shyX: 0, shyY: 0, gx: 0, gy: 0, lean: 0 },
      placed: false,
      dock: { state: "free", t: 0, from: null, mode: "fly" },
      wander: { x: waveParams(random), y: waveParams(random, 0.85), look: waveParams(random, 2.2) },
      nextHop: 3 + random() * 5,
      depth: 0.6 + random() * 0.35,
      seat: { u: 0.08 + random() * 0.84, v: 0.25 + random() * 0.6 },
      anchor: null,
      pale: 0,
    };
  });

  // Crowd: extra small Sats in the blurred layer only, one InstancedMesh per shape
  // plus one for all eyes (5 draw calls). Placement is a seeded jittered grid.
  const crowd = crowdOn ? (phone ? createPhoneCrowd() : createCrowd()) : null;
  function createPhoneCrowd() {
    const capacity = 6;
    const pool = (scene) => makeGroup(SATS.flatMap((_, s) => Array.from({ length: capacity }, () => ({ shape: s }))), scene);
    const groups = [pool(layers.far.scene), layers.mid ? pool(layers.mid.scene) : null].filter(Boolean);
    return { members: [], groups, rows: 0, phone: true, capacity, far: groups[0], mid: groups[1] || groups[0] };
  }
  function createCrowd() {
    const count = phone
      ? Math.round(clamp((innerWidth * innerHeight) / 26000, 9, 14))
      : Math.round(clamp((innerWidth * innerHeight) / 56000, 10, 26));
    const cols = Math.max(2, Math.round(Math.sqrt(count * (innerWidth / innerHeight))));
    const rows = Math.ceil(count / cols);
    const members = [];
    for (let i = 0; i < count; i++) {
      const cell = { c: i % cols, r: Math.floor(i / cols) };
      members.push({
        shape: i % SATS.length,
        u: (cell.c + 0.15 + random() * 0.7) / cols,
        v: (cell.r + 0.15 + random() * 0.7) / rows,
        depth: 0.2 + random() * 0.8,
        phase: random() * TAU,
        wx: waveParams(random, 1.3),
        wy: waveParams(random, 1.1),
        blinkAt: random() * 6,
      });
    }
    // On phones the nearest third goes to the middle layer.
    const midCut = phone ? 0.68 : 2;
    const groups = [
      makeGroup(members.filter((mm) => mm.depth < midCut), layers.far.scene),
      layers.mid ? makeGroup(members.filter((mm) => mm.depth >= midCut), layers.mid.scene) : null,
    ].filter((g) => g && g.members.length);
    return { members, groups, rows };
  }
  function makeGroup(members, scene) {
    const bodyMaterial = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
    const eyeMaterial = new THREE.MeshStandardMaterial({ roughness: 0.2, metalness: 0 });
    const bodies = SATS.map((spec, s) => {
      const geometry = bodyGeometry(spec.shape, { detail: 0.5 });
      const mesh = new THREE.InstancedMesh(geometry, bodyMaterial, Math.max(1, members.filter((mm) => mm.shape === s).length));
      mesh.frustumCulled = false;
      mesh.count = members.filter((mm) => mm.shape === s).length;
      scene.add(mesh);
      return { mesh, geometry, tint: new THREE.Color(spec.color) };
    });
    const eyes = new THREE.InstancedMesh(eyeGeometry, eyeMaterial, members.length * 2);
    eyes.frustumCulled = false;
    scene.add(eyes);
    return { members, bodies, eyes, bodyMaterial, eyeMaterial };
  }

  const tmpMatrix = new THREE.Matrix4();
  const tmpLocal = new THREE.Matrix4();
  const tmpPosition = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpScale = new THREE.Vector3();
  const tmpColor = new THREE.Color();
  const white = new THREE.Color("#ffffff");
  const eyeInk = new THREE.Color(EYE_INK);

  // Phone perspective: parallax, size and paleness all follow depth, so near
  // members are bigger and faster and far ones smaller, paler and slower.
  // Colour strength is capped so the worst case behind small muted text stays
  // at WCAG AA (4.5:1), see the contrast note in the report.
  const parallaxK = (depth) => (phone ? 0.1 + 0.6 * depth : depth * 0.32);
  const crowdStrength = (depth) => (phone ? 0.24 + 0.3 * depth : 0.35 + 0.45 * depth);
  const crowdMemberSize = (depth) => (phone ? (depth >= 0.68 ? mix(40, 64, (depth - 0.68) / 0.32) : mix(14, 34, depth / 0.68)) : mix(20, 56, depth));

  function updateCrowd(time, still, heroProgress) {
    if (!crowd) return;
    const margin = 90;
    const span = view.h + margin * 2;
    const spanX = view.w + margin * 2;
    const t = still ? 0 : time;
    const pitchFromScroll = clamp(-flowVel.y / 2200, -0.45, 0.45);
    for (const group of crowd.groups) {
      const slots = SATS.map(() => 0);
      group.members.forEach((member, i) => {
        const body = group.bodies[member.shape];
        const slot = slots[member.shape]++;
        const depth = member.depth;
        const k = parallaxK(depth);
        const size = crowdMemberSize(depth);
        const drift = still ? 0 : flow.y * k;
        const rawY = member.v * span - drift + wave(member.wy, t) * 40 * (0.4 + depth) + tilt.y * 18 * depth;
        const y = (((rawY % span) + span) % span) - margin;
        const rawX = member.u * view.w + wave(member.wx, t) * view.w * 0.05 - (still ? 0 : flow.x * k) + tilt.x * 22 * depth;
        const x = (((rawX + margin) % spanX) + spanX) % spanX - margin;
        // Pale with distance, invisible in the hero and while passing under the header.
        const visible = heroProgress * smoothstep(page.headerBottom - 10, page.headerBottom + size, y);
        const strength = visible * crowdStrength(depth);
        const scale = (size / BODY_UNITS) * (visible > 0.02 ? 1 : 0);
        const blinkPhase = still ? 1 : (t - member.blinkAt) % 5.3;
        const blink = blinkPhase < 0.16 ? Math.sin((Math.PI * blinkPhase) / 0.16) : 0;
        const squash = 0.03 * Math.sin(t * 1.7 + member.phase);
        // Turn and tilt enough to show the bevel: idle sway, scroll pitch, device tilt.
        const sway = phone ? 0.5 : 0.3;
        tmpEuler.set(
          0.05 * Math.sin(t * 0.5 + member.phase) + (phone ? pitchFromScroll * (0.4 + depth) + tilt.y * 0.3 : 0),
          sway * Math.sin(t * 0.4 + member.phase) + (phone ? tilt.x * 0.4 : 0),
          0.09 * Math.sin(t * 0.3 + member.phase * 2),
        );
        tmpQuat.setFromEuler(tmpEuler);
        tmpPosition.set(x - view.w / 2, frameBox.h / 2 - (y + frameBox.off), depth * 30);
        tmpScale.set(scale * (1 + squash), scale * (1 - squash), scale);
        tmpMatrix.compose(tmpPosition, tmpQuat, tmpScale);
        body.mesh.setMatrixAt(slot, tmpMatrix);
        body.mesh.setColorAt(slot, tmpColor.copy(white).lerp(body.tint, strength));
        const look = 3 * Math.sin(t * 0.7 + member.phase);
        for (let e = 0; e < 2; e++) {
          tmpLocal.compose(tmpPosition.set(e ? 13 + look : -13 + look, 2, FRONT_Z - 0.4), tmpQuat.identity(), tmpScale.set(1, 1 - 0.88 * blink, 0.42));
          group.eyes.setMatrixAt(i * 2 + e, tmpLocal.premultiply(tmpMatrix));
          group.eyes.setColorAt(i * 2 + e, tmpColor.copy(white).lerp(eyeInk, strength * 0.9));
        }
      });
      for (const body of group.bodies) {
        body.mesh.instanceMatrix.needsUpdate = true;
        if (body.mesh.instanceColor) body.mesh.instanceColor.needsUpdate = true;
      }
      group.eyes.instanceMatrix.needsUpdate = true;
      if (group.eyes.instanceColor) group.eyes.instanceColor.needsUpdate = true;
    }
  }

  const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
  const saveData = Boolean(navigator.connection && navigator.connection.saveData);
  const isStill = () => motionQuery.matches || saveData || document.documentElement.dataset.motion === "paused";

  const view = { w: innerWidth, h: innerHeight };
  const page = { readRects: [], contentLeft: 0, headerBottom: 0, hero: null, heroCopy: null, heroLines: [], sections: [], avoid: [], docks: new Map() };
const input = { pointerX: null, pointerY: null, lastScrollY: scrollY, lastActive: 0, scrollSpeed: 0 };
  let roamClock = 0;
  let stillFrame = false;
  // Parallax input: page scroll minus what a pinned track turned into sideways travel.
  const flow = { x: 0, y: 0 };
  const flowVel = { x: 0, y: 0 };
  // Device tilt (Android fires deviceorientation without a prompt; iOS needs a
  // permission prompt, so it is skipped there). Small, clamped, recentred slowly.
  const tilt = { x: 0, y: 0, tx: 0, ty: 0, base: null };
  function onOrientation(event) {
    if (event.beta == null || event.gamma == null) return;
    if (!tilt.base) tilt.base = { beta: event.beta, gamma: event.gamma };
    tilt.base.beta += (event.beta - tilt.base.beta) * 0.01;
    tilt.base.gamma += (event.gamma - tilt.base.gamma) * 0.01;
    tilt.tx = clamp((event.gamma - tilt.base.gamma) / 14, -1, 1);
    tilt.ty = clamp((event.beta - tilt.base.beta) / 14, -1, 1);
  }
  const useTilt = phone && typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission !== "function";
  function readFlow() {
    const off = typeof options.scrollOffset === "function" ? options.scrollOffset() : null;
    const x = off ? off.x || 0 : 0;
    const y = scrollY - (off ? off.y || 0 : 0);
    const dx = x - flow.x;
    const dy = y - flow.y;
    flow.x = x; flow.y = y;
    return { dx, dy };
  }

  function pageRect(element) {
    const r = element.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top + scrollY, bottom: r.bottom + scrollY, width: r.width, height: r.height };
  }

  let canvasSize = "";
  let measures = 0;
  function measure() {
    // On phones the address bar grows and shrinks the viewport while scrolling:
    // keep the largest height seen for the current width.
    view.h = phone && view.w === innerWidth ? Math.max(view.h, innerHeight) : innerHeight;
    view.w = innerWidth;
    const content = document.querySelector(options.contentSelector);
    if (content) {
      const style = getComputedStyle(content);
      page.contentLeft = content.getBoundingClientRect().left + parseFloat(style.paddingLeft || "0");
    }
    const header = document.querySelector(options.headerSelector);
    page.headerBottom = header ? header.getBoundingClientRect().height : 0;
    const hero = document.querySelector(options.heroSelector);
    const heroCopy = document.querySelector(options.heroCopySelector);
    page.hero = hero ? pageRect(hero) : null;
    page.heroCopy = heroCopy ? pageRect(heroCopy) : null;
    page.readRects = readingRects();
    page.live = [...document.querySelectorAll(options.liveSelector)];
    page.docks = new Map([...document.querySelectorAll(options.dockSelector)].map((el) => [el.dataset.satsDock, el]));
    page.heroLines = titleLines(document.querySelector(options.heroTitleSelector));
    page.sections = [...document.querySelectorAll(options.sectionSelector)].map((el) => ({ host: el.dataset.satsHost, ...pageRect(el) }));
    page.avoid = [...document.querySelectorAll(options.avoidSelector)].map((el) => {
      const fixed = Boolean(el.closest(options.headerSelector));
      const rect = pageRect(el);
      return fixed ? { ...rect, fixed, top: rect.top - scrollY, bottom: rect.bottom - scrollY } : { ...rect, fixed };
    });
    frameBox.over = glued ? Math.round(view.h * 0.2) : 0;
    frameBox.h = view.h + frameBox.over * 2;
    if (glued) for (const el of [container, overlay]) el.style.height = frameBox.h + "px";
    if (phone) measurePhone();
    // Resizing reallocates every canvas: only when the size really changed.
    const sizeKey = view.w + "x" + frameBox.h;
    measures++;
    if (sizeKey === canvasSize) return;
    canvasSize = sizeKey;
    for (const layer of Object.values(layers)) {
      layer.renderer.setSize(view.w, frameBox.h, false);
      layer.camera.aspect = view.w / frameBox.h;
      layer.camera.position.set(0, 0, frameBox.h / 2 / Math.tan(THREE.MathUtils.degToRad(layer.camera.fov / 2)));
      layer.camera.lookAt(0, 0, 0);
      layer.camera.updateProjectionMatrix();
    }
  }

  // Everything a sharp Sat must never cover: text line boxes (so short lines leave
  // room beside them) plus media, code blocks, buttons and cards. Page coordinates.
  function readingRects() {
    const rects = [];
    const root = document.querySelector(options.textSelector);
    if (!root) return rects;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim() || (node.parentElement && node.parentElement.closest(options.liveSelector))) continue;
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        if (r.width < 2 || r.height < 2) continue;
        rects.push({ left: r.left, right: r.right, top: r.top + scrollY, bottom: r.bottom + scrollY });
      }
    }
    for (const el of document.querySelectorAll(options.boxSelector)) {
      if (el.closest("[hidden], [aria-hidden='true']") || el.closest(options.liveSelector) || (el.tagName === "IMG" && el.getAttribute("alt") === "")) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      rects.push({ left: r.left, right: r.right, top: r.top + scrollY, bottom: r.bottom + scrollY });
    }
    rects.sort((a, b) => a.top - b.top);
    return rects;
  }

  let visibleRects = [];
  function collectVisibleRects() {
    if (phone) {
      visibleRects = [];
      const seen = new Set();
      for (let b = Math.floor((scrollY - 40) / BIN); b <= Math.floor((scrollY + view.h + 40) / BIN); b++) {
        for (const bins of [phonePage.text, phonePage.boxes]) {
          for (const r of bins.get(b) || []) {
            if (seen.has(r)) continue;
            seen.add(r);
            visibleRects.push({ left: r.left, right: r.right, top: r.top - scrollY, bottom: r.bottom - scrollY });
          }
        }
      }
      return;
    }
    const top = scrollY - 40;
    const bottom = scrollY + view.h + 40;
    visibleRects = [];
    for (const r of page.readRects) {
      if (r.top > bottom) break;
      if (r.bottom >= top) visibleRects.push({ left: r.left, right: r.right, top: r.top - scrollY, bottom: r.bottom - scrollY });
    }
    for (const live of page.live) {
      const box = live.getBoundingClientRect();
      if (box.bottom < -40 || box.top > view.h + 40) continue;
      for (const el of live.querySelectorAll(options.liveBoxSelector)) {
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.right < -40 || r.left > view.w + 40 || r.bottom < -40 || r.top > view.h + 40) continue;
        const left = Math.max(r.left, box.left - 8);
        const right = Math.min(r.right, box.right + 8);
        if (right - left > 2) visibleRects.push({ left, right, top: r.top, bottom: r.bottom });
      }
    }
  }

  function coversReading(x, y, half, pad) {
    if (y - half < page.headerBottom + 4) return true;
    for (const r of visibleRects) {
      if (x + half + pad > r.left && x - half - pad < r.right && y + half + pad > r.top && y - half - pad < r.bottom) return true;
    }
    return false;
  }

  // Rects of the rendered headline lines (text only), so narrow layouts can use the space beside short lines.
  function titleLines(title) {
    if (!title) return [];
    const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const lines = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        if (r.width < 4) continue;
        lines.push({ left: r.left, right: r.right, top: r.top + scrollY, bottom: r.bottom + scrollY });
      }
    }
    return lines;
  }

  // Narrow screens have no gutters: two Sats peek in beside the short headline
  // lines, then slide out sideways as the hero leaves. Nothing sits behind body copy.
  function narrowTarget(id, heroSpan) {
    const pose = NARROW_POSE[id];
    const side = pose ? pose.side : LANE_POSE[id].side;
    let size = clamp(view.w * 0.17, 56, 104);
    const off = (y) => ({ x: side < 0 ? -size : view.w + size, y, size, focus: 1, presence: 1, clampTop: false });
    const lines = page.heroLines;
    if (!pose || !lines.length) return off(view.h * LANE_POSE[id].fy);
    const line = pose.line === "first" ? lines[0] : lines[lines.length - 1];
    const y = (line.top + line.bottom) / 2 - scrollY;
    const flank = side < 0 ? line.left : view.w - line.right;
    // Both eyes must stay on screen: the outer eye ends ~0.21 of the width past the centre.
    size = Math.min(size, (flank - 12) / 0.74);
    if (size < 44) return off(y);
    const visible = Math.min(size * 0.84, flank - 12);
    const shown = { x: side < 0 ? visible - size / 2 : view.w - visible + size / 2, y, size, focus: 1, presence: 1, clampTop: false };
    const leave = smoothstep(0.06, 0.42, scrollY / heroSpan);
    const gone = off(y);
    // Already laid out against the measured headline line boxes.
    return { x: mix(shown.x, gone.x, leave), y, size, focus: 1, presence: 1, clampTop: false, trusted: true };
  }


  // ---- Phones: posts -----------------------------------------------------------
  // A phone page has no free side columns, so on phones the Sats do not wander:
  // each one sits on a post, an empty spot of the page found from the real layout
  // (gaps between sections, beside short headings, beside carousels), and scrolls
  // with it. Posts keep a minimum distance from each other and from the content:
  //   clear: named Sats, sharp, away from text, cards and buttons;
  //   mid:   nearer crowd members, away from text, cards and buttons;
  //   far:   small pale members, may sit behind text, never on a card or button.
  const POST = {
    clear: { r: [24, 33], gap: 30, spacing: 250, depth: [0.8, 1] },
    mid: { r: [14, 22], gap: 22, spacing: 180, depth: [0.5, 0.75] },
    far: { r: [7, 13], gap: 10, spacing: 155, depth: [0.1, 0.4] },
  };
  const DRIFT = { clear: 0, mid: 6, far: 16 };
  const WOBBLE = 4;
  const BIN = 120;
  const PHONE_BOXES = ".demo-chip, .release, .provider, .step-index, .rail-dots, .cap-progress, .view-switch, .install-tabs, .copy-button, .menu-toggle, .demo-slot, .snippet, .fan-deck-stage, [class*='chip'], [class*='badge'], a.button, .text-link";
  const phonePage = { posts: [], text: new Map(), boxes: new Map(), claimed: new Map() };
  const counters = { pairs: 0, overText: 0, overBoxes: 0, frames: 0, worst: null };
  // Diamond and hexagon corners reach further than a circle: 0.47 of the size.
  const R_K = 0.47;
  const radiusOf = (size) => size * R_K;
  // Sats fade out before they reach the sticky header instead of being cut by it.
  const headerFade = (y, r) => smoothstep(page.headerBottom + r * 0.4, page.headerBottom + r * 2.2, y) * (Number.isFinite(page.bandTop) ? 1 - smoothstep(page.bandTop - r * 2.2, page.bandTop - r * 0.4, y) : 1);
  // Fixed bars over the page (the language banner) hide what passes under them,
  // so the Sats fade out before them the same way as under the header.
  function readBand() {
    const banner = document.querySelector(".language-banner");
    page.bandTop = banner && !banner.hidden ? banner.getBoundingClientRect().top : Infinity;
  }

  function binAdd(bins, rect) {
    for (let b = Math.floor(rect.top / BIN); b <= Math.floor(rect.bottom / BIN); b++) {
      if (!bins.has(b)) bins.set(b, []);
      bins.get(b).push(rect);
    }
  }
  function rectDistance(x, y, r) {
    const dx = Math.max(r.left - x, 0, x - r.right);
    const dy = Math.max(r.top - y, 0, y - r.bottom);
    return Math.hypot(dx, dy);
  }
  // Distance from a page point to the nearest rect in the bins, capped at limit.
  function clearance(bins, x, y, limit) {
    let best = limit;
    for (let b = Math.floor((y - limit) / BIN); b <= Math.floor((y + limit) / BIN); b++) {
      const list = bins.get(b);
      if (!list) continue;
      for (const r of list) {
        const d = rectDistance(x, y, r);
        if (d < best) { best = d; if (best <= 0) return 0; }
      }
    }
    return best;
  }

  const opaque = (color) => color !== "transparent" && !/(, |\/ )0(\.0\d*)?\)$/.test(color);
  function isFramed(el) {
    if (el instanceof SVGElement || el.offsetWidth < 24 || el.offsetHeight < 16 || el.offsetWidth >= view.w - 2) return false;
    const style = getComputedStyle(el);
    if (opaque(style.backgroundColor)) return true;
    return ["Top", "Right", "Bottom", "Left"].every((side) => parseFloat(style["border" + side + "Width"]) > 0 && opaque(style["border" + side + "Color"]));
  }

  // Boxes are read where they end up, not where their entrance animation starts.
  const settledStyle = document.createElement("style");
  settledStyle.textContent = "[data-reveal] { transform: none !important; translate: none !important; transition: none !important; animation: none !important; }";
  let layoutKey = "";
  function measurePhone() {
    document.head.append(settledStyle);
    try { readPhoneLayout(); } finally { settledStyle.remove(); }
  }
  function readPhoneLayout() {
    const text = new Map();
    const boxes = new Map();
    const rail = "[data-rail], [data-cap-slider]";
    const skip = (el) => !el || el.closest(options.headerSelector) || el.closest("[hidden]");
    const roots = [...document.querySelectorAll(options.textSelector + ", " + options.footerSelector)];
    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (!node.textContent.trim() || skip(parent) || parent.closest(rail)) continue;
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) {
          if (r.width < 2 || r.height < 2) continue;
          binAdd(text, { left: r.left, right: r.right, top: r.top + scrollY, bottom: r.bottom + scrollY });
        }
      }
    }
    // Listed selectors, plus anything drawn as a framed or filled box whatever its class.
    const framed = roots.flatMap((root) => [...root.querySelectorAll("*")]).filter(isFramed);
    const listed = document.querySelectorAll(options.boxSelector + ", " + PHONE_BOXES + ", " + options.avoidSelector + ", " + options.footerSelector + " :is(button, img, .brand)");
    for (const el of new Set([...listed, ...framed])) {
      // Decoration inside a hidden wrapper (the hero backdrop) is not content.
      if (skip(el) || el.closest(rail) || el.parentElement.closest("[aria-hidden='true']")) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      binAdd(boxes, { left: r.left, right: r.right, top: r.top + scrollY, bottom: r.bottom + scrollY });
    }
    // A carousel is a band across the whole width: its cards slide under the peek.
    for (const el of document.querySelectorAll(rail)) {
      if (skip(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.height < 2) continue;
      binAdd(boxes, { left: 0, right: view.w, top: r.top + scrollY - 4, bottom: r.bottom + scrollY + 4 });
    }
    phonePage.text = text;
    phonePage.boxes = boxes;
    // Same layout as before: keep the posts, so no Sat has to move.
    let key = view.w + ":" + document.documentElement.scrollHeight;
    for (const bins of [text, boxes]) for (const list of bins.values()) for (const r of list) key += "|" + Math.round(r.left) + "," + Math.round(r.top) + "," + Math.round(r.right) + "," + Math.round(r.bottom);
    if (key === layoutKey) return;
    layoutKey = key;
    page.docH = document.documentElement.scrollHeight;
    phonePage.posts = makePosts();
    phonePage.claimed.clear();
    for (const sat of sats) sat.post = null;
  }

  function makePosts() {
    const rng = mulberry32(options.seed * 31 + 7);
    const start = page.hero ? page.hero.bottom + 24 : page.headerBottom + 40;
    const end = page.docH - 24;
    const candidates = [];
    for (let y = start; y < end; y += 16) for (let x = 12; x <= view.w - 12; x += 14) candidates.push({ x: x + (rng() - 0.5) * 8, y: y + (rng() - 0.5) * 8, k: rng() });
    candidates.sort((a, b) => a.k - b.k);
    const posts = [];
    const near = new Map();
    const tooClose = (x, y, r, cls) => {
      const spacing = POST[cls].spacing;
      for (let b = Math.floor((y - spacing) / BIN); b <= Math.floor((y + spacing) / BIN); b++) {
        for (const p of near.get(b) || []) {
          const d = Math.hypot(p.x - x, p.y - y);
          if (d < Math.max(spacing, p.r + r + DRIFT[p.cls] + DRIFT[cls] + WOBBLE * 2 + 12)) return true;
        }
      }
      return false;
    };
    for (const cls of ["clear", "mid", "far"]) {
      const spec = POST[cls];
      const reach = spec.r[1] + spec.gap + DRIFT[cls] + WOBBLE;
      for (const c of candidates) {
        const room = Math.min(c.x - 6, view.w - 6 - c.x);
        const box = clearance(phonePage.boxes, c.x, c.y, reach + 1);
        const txt = cls === "far" ? Infinity : clearance(phonePage.text, c.x, c.y, reach + 1);
        const r = Math.min(spec.r[1], room, Math.min(box, txt) - spec.gap - DRIFT[cls] - WOBBLE);
        if (r < spec.r[0] || tooClose(c.x, c.y, r, cls)) continue;
        const post = {
          id: posts.length, cls, x: c.x, y: c.y, r,
          size: r / R_K,
          depth: mix(spec.depth[0], spec.depth[1], rng()),
          shape: posts.length % SATS.length,
          phase: rng() * TAU, wx: waveParams(rng, 0.8), wy: waveParams(rng, 0.7), blinkAt: rng() * 6,
        };
        posts.push(post);
        const b = Math.floor(c.y / BIN);
        if (!near.has(b)) near.set(b, []);
        near.get(b).push(post);
      }
    }
    return posts.sort((a, b) => a.y - b.y);
  }

  // Screen position of a post this frame: small idle drift ("yurui") plus a
  // bounded parallax for the deeper classes, so neighbours never meet.
  function postAt(post, t) {
    const sy = post.y - scrollY;
    const drift = DRIFT[post.cls];
    const parallax = drift && !stillFrame ? clamp((sy - view.h / 2) * -0.04, -drift, drift) : 0;
    return {
      x: post.x + wave(post.wx, t) * WOBBLE,
      y: sy + parallax + wave(post.wy, t) * WOBBLE,
      r: post.r,
    };
  }

  function visiblePosts(margin) {
    const top = scrollY - margin;
    const bottom = scrollY + view.h + margin;
    const out = [];
    for (const post of phonePage.posts) {
      if (post.y < top) continue;
      if (post.y > bottom) break;
      out.push(post);
    }
    return out;
  }

  function updatePhoneCrowd(time, still, heroProgress) {
    const t = still ? 0 : time;
    const used = new Map();
    const pitch = clamp(-flowVel.y / 2200, -0.4, 0.4);
    for (const group of crowd.groups) used.set(group, SATS.map(() => 0));
    for (const post of visiblePosts(80)) {
      if (post.cls === "clear" || phonePage.claimed.has(post.id)) continue;
      const group = post.cls === "far" ? crowd.far : crowd.mid;
      const slots = used.get(group);
      if (slots[post.shape] >= crowd.capacity) continue;
      const at = postAt(post, t);
      const visible = heroProgress * headerFade(at.y, post.r);
      if (visible < 0.02) continue;
      const slot = slots[post.shape]++;
      const body = group.bodies[post.shape];
      const strength = visible * crowdStrength(post.depth);
      // Shrinks as it fades: a white Sat would still show its shading as a grey ghost.
      const scale = (post.size / BODY_UNITS) * smoothstep(0, 0.4, visible);
      const blinkPhase = still ? 1 : (t - post.blinkAt) % 5.3;
      const blink = blinkPhase < 0.16 ? Math.sin((Math.PI * blinkPhase) / 0.16) : 0;
      const squash = 0.03 * Math.sin(t * 1.7 + post.phase);
      tmpEuler.set(0.05 * Math.sin(t * 0.5 + post.phase) + pitch * (0.4 + post.depth), 0.5 * Math.sin(t * 0.4 + post.phase), 0.09 * Math.sin(t * 0.3 + post.phase * 2));
      tmpQuat.setFromEuler(tmpEuler);
      tmpPosition.set(at.x - view.w / 2, frameBox.h / 2 - (at.y + frameBox.off), post.depth * 30);
      tmpScale.set(scale * (1 + squash), scale * (1 - squash), scale);
      tmpMatrix.compose(tmpPosition, tmpQuat, tmpScale);
      body.mesh.setMatrixAt(slot, tmpMatrix);
      body.mesh.setColorAt(slot, tmpColor.copy(white).lerp(body.tint, strength));
      const index = post.shape * crowd.capacity + slot;
      const look = 3 * Math.sin(t * 0.7 + post.phase);
      for (let e = 0; e < 2; e++) {
        tmpLocal.compose(tmpPosition.set(e ? 13 + look : -13 + look, 2, FRONT_Z - 0.4), tmpQuat.identity(), tmpScale.set(1, 1 - 0.88 * blink, 0.42));
        group.eyes.setMatrixAt(index * 2 + e, tmpLocal.premultiply(tmpMatrix));
        group.eyes.setColorAt(index * 2 + e, tmpColor.copy(white).lerp(eyeInk, strength * 0.9));
      }
      if (visible > 0.3) drawnPosts.push({ x: at.x, y: at.y, r: at.r, cls: post.cls });
    }
    for (const group of crowd.groups) {
      const slots = used.get(group);
      group.bodies.forEach((body, s) => {
        body.mesh.count = slots[s];
        body.mesh.instanceMatrix.needsUpdate = true;
        if (body.mesh.instanceColor) body.mesh.instanceColor.needsUpdate = true;
      });
      // Eyes are indexed per shape block; hide the unused ones by scaling to zero.
      for (let s = 0; s < SATS.length; s++) {
        for (let k = slots[s]; k < crowd.capacity; k++) {
          const index = s * crowd.capacity + k;
          tmpMatrix.makeScale(0, 0, 0);
          group.eyes.setMatrixAt(index * 2, tmpMatrix);
          group.eyes.setMatrixAt(index * 2 + 1, tmpMatrix);
        }
      }
      group.eyes.instanceMatrix.needsUpdate = true;
      if (group.eyes.instanceColor) group.eyes.instanceColor.needsUpdate = true;
    }
  }
  let drawnPosts = [];

  // A named Sat on a phone rides a clear post. When its post scrolls away it is
  // off screen, so it can take a free post just outside the view, ahead of the
  // reader, without being seen to jump.
  function claimPost(sat, near) {
    if (sat.post) phonePage.claimed.delete(sat.post.id);
    sat.post = null;
    let best = null;
    let bestScore = Infinity;
    const down = flowVel.y >= 0;
    for (const post of phonePage.posts) {
      if (post.cls !== "clear" || phonePage.claimed.has(post.id)) continue;
      const sy = post.y - scrollY;
      let score;
      if (near) {
        if (sy < -view.h * 0.5 || sy > view.h * 1.5) continue;
        score = Math.hypot(post.x - near.x, sy - near.y);
      }
      else {
        const offBelow = sy - (view.h + post.size);
        const offAbove = -post.size - sy;
        if (offBelow < 0 && offAbove < 0) continue;
        score = offBelow >= 0 ? offBelow * (down ? 1 : 2.5) : offAbove * (down ? 2.5 : 1);
        if (score > view.h * 2) continue;
      }
      if (score < bestScore) { bestScore = score; best = post; }
    }
    if (best) { phonePage.claimed.set(best.id, sat.spec.id); sat.post = best; }
    return best;
  }
  function phoneSpot(sat, crowdVisible) {
    let post = sat.post;
    const offScreen = (y, size) => y < -size || y > view.h + size;
    if (!post || offScreen(post.y - scrollY, post.size * 1.5)) {
      const m = sat.motion;
      const visibleNow = sat.placed && m.presence > 0.05 && m.y > 0 && m.y < view.h && m.x > m.size * 0.25 && m.x < view.w - m.size * 0.25;
      // Seen on screen: settle on the nearest free post. Off screen: take one just
      // outside the view, ahead of the reader, and appear there.
      post = claimPost(sat, visibleNow ? { x: m.x, y: m.y } : null);
      if (post && !visibleNow) sat.snap = true;
    }
    if (!post) return { x: -200, y: view.h + 200, size: 60, focus: 1, presence: 0, pale: 0, clampTop: false, crowd: true, posted: true };
    const at = postAt(post, roamClock);
    const underHeader = headerFade(at.y, post.r);
    return { x: at.x, y: at.y, size: post.size, focus: 1, presence: crowdVisible * underHeader, pale: crowdPale(post.depth) * 0.6, clampTop: false, crowd: true, posted: true };
  }

  // Per-frame checks (phones): Sats overlapping each other, sharp Sats on text,
  // any Sat on a card, chip or button. Docked Sats and dock flights are left out.
  function screenBins(bins, x, y, r) {
    return clearance(bins, x, y + scrollY, r + 1) < r;
  }
  function countPhone() {
    const items = drawnPosts.slice();
    for (const sat of sats) {
      const m = sat.motion;
      if (sat.dock.state !== "free" || !sat.lastTarget || !(sat.lastTarget.posted || sat.lastTarget.glued)) continue;
      if (m.presence * m.focus < 0.3 || m.y < page.headerBottom) continue;
      items.push({ x: m.x, y: sat.dock.drawY ?? m.y, r: radiusOf(m.size), cls: "clear", id: sat.spec.id, seated: Boolean(sat.seated), ty: Math.round(sat.lastTarget.y), focus: Number(m.focus.toFixed(2)) });
    }
    counters.frames++;
    for (let a = 0; a < items.length; a++) {
      const A = items[a];
      if (A.y < page.headerBottom || A.y - A.r > Math.min(view.h, page.bandTop) || A.x + A.r < 0 || A.x - A.r > view.w) continue;
      if (screenBins(phonePage.boxes, A.x, A.y, A.r)) { counters.overBoxes++; counters.worst = { kind: "box", ...A, scroll: Math.round(scrollY) }; }
      if (A.cls !== "far" && screenBins(phonePage.text, A.x, A.y, A.r)) { counters.overText++; counters.worst = { kind: "text", ...A, scroll: Math.round(scrollY) }; if ((counters.log ||= []).length < 12) counters.log.push(counters.worst); }
      for (let b = a + 1; b < items.length; b++) {
        const B = items[b];
        if (Math.hypot(A.x - B.x, A.y - B.y) < A.r + B.r) { counters.pairs++; counters.worst = { kind: "pair", a: A, b: B, scroll: Math.round(scrollY) }; }
      }
    }
  }

  // Crowd mode: outside the section host role and the cards, the named Sats are
  // members of the crowd (same size, paleness and parallax), so being called into a
  // card or released from it never swaps one object for another.
  const crowdRole = options.mode === "crowd";
  const CROWD_MARGIN = 110;
  // On phones the named Sats are the nearest crowd members: big, sharp where
  // the page is clear (the legibility rule still applies), pale when blurred.
  const crowdSize = (depth) => (phone ? mix(46, 70, depth) : mix(20, 56, depth)) / 0.86;
  const crowdPale = (depth) => 1 - crowdStrength(depth);
  const wanderX = (sat) => wave(sat.wander.x, roamClock) * view.w * 0.05;
  const wanderY = (sat, depth) => wave(sat.wander.y, roamClock) * 40 * (0.4 + depth);

  function setAnchor(sat, x, y) {
    sat.anchor = { x: x - wanderX(sat), y: y - wanderY(sat, sat.depth), scroll: flow.y, scrollX: flow.x };
  }

  function crowdSpot(sat, crowdVisible) {
    const depth = sat.depth;
    const size = crowdSize(depth);
    if (!sat.anchor) {
      sat.anchor = { x: sat.seat.u * view.w, y: sat.seat.v * view.h, scroll: flow.y, scrollX: flow.x };
    }
    const a = sat.anchor;
    const span = view.h + CROWD_MARGIN * 2;
    let y = a.y - (flow.y - a.scroll) * parallaxK(depth) + wanderY(sat, depth) + tilt.y * 18 * depth;
    // Wrap only while off screen, like the instanced crowd.
    if (y < -CROWD_MARGIN) { a.y += span; y += span; sat.snap = true; }
    else if (y > view.h + CROWD_MARGIN) { a.y -= span; y -= span; sat.snap = true; }
    const spanX = view.w + CROWD_MARGIN * 2;
    let x = a.x - (flow.x - a.scrollX) * parallaxK(depth) + wanderX(sat) + tilt.x * 22 * depth;
    if (x < -CROWD_MARGIN) { a.x += spanX; x += spanX; sat.snap = true; }
    else if (x > view.w + CROWD_MARGIN) { a.x -= spanX; x -= spanX; sat.snap = true; }
    const underHeader = smoothstep(page.headerBottom - 10, page.headerBottom + size, y);
    return { x, y, size, focus: phone ? 1 : 0, presence: crowdVisible * underHeader, pale: crowdPale(depth), clampTop: false, crowd: true };
  }

  // Below the hero the named Sats wander over the whole background on smooth seeded
  // paths. The section host keeps to its gutter (always sharp); the others may cross
  // the reading column but only stay sharp where nothing is to be read.
  function roamTarget(sat, isHost, gutter, laneTop, laneHeight, laneSize) {
    const t = roamClock;
    const nx = wave(sat.wander.x, t);
    const ny = wave(sat.wander.y, t);
    if (isHost && gutter >= 104) {
      const side = LANE_POSE[sat.spec.id].side;
      return {
        x: (side < 0 ? gutter / 2 : view.w - gutter / 2) + nx * gutter * 0.1,
        y: laneTop + laneHeight * (0.5 + 0.36 * ny),
        size: laneSize,
        focus: 1,
        presence: 1,
      };
    }
    return {
      x: view.w * (0.5 + 0.46 * nx),
      y: laneTop + laneHeight * (0.5 + 0.4 * ny),
      size: laneSize * 0.8,
      focus: 1,
      presence: 1,
    };
  }

  // Free Sats keep a little personal space so their paths never stack up.
  function separate(wanted) {
    for (let a = 0; a < wanted.length; a++) {
      for (let b = a + 1; b < wanted.length; b++) {
        const A = wanted[a];
        const B = wanted[b];
        const dx = B.x - A.x;
        const dy = B.y - A.y;
        const dist = Math.hypot(dx, dy) || 1;
        const min = (A.size + B.size) * 0.85;
        if (dist < min) {
          const push = (min - dist) / 2;
          A.x -= (dx / dist) * push; A.y -= (dy / dist) * push;
          B.x += (dx / dist) * push; B.y += (dy / dist) * push;
        }
      }
    }
    return wanted;
  }

  function currentHost() {
    const line = scrollY + view.h * 0.45;
    const section = page.sections.find((s) => s.top <= line && s.bottom > line);
    return section ? section.host : null;
  }

  // Where each Sat wants to be this frame, in viewport px.
  function targets() {
    const gutter = page.contentLeft;
    const wide = gutter >= 104;
    const heroSpan = page.hero ? Math.max(1, page.hero.bottom - page.headerBottom) : 1;
    const heroProgress = page.hero ? smoothstep(0.08, 0.75, scrollY / heroSpan) : 1;
    const host = currentHost();
    const laneTop = page.headerBottom;
    const laneHeight = view.h - laneTop;

    return sats.map((sat) => {
      const id = sat.spec.id;
      if (!wide) {
        const peek = narrowTarget(id, heroSpan);
        if (crowdRole) {
          const crowdVisible = page.hero ? smoothstep(0.2, 0.9, scrollY / heroSpan) : 1;
          const leaving = peek.trusted ? smoothstep(0.06, 0.42, scrollY / heroSpan) : 1;
          if (phone) {
            // Hero flank and posts are two seats: a Sat changes seat only while it
            // cannot be seen, so it never crosses the headline or a button.
            const m = sat.motion;
            const seen = sat.placed && m.presence > 0.05 && m.y > -m.size && m.y < view.h + m.size && m.x > -m.size * 0.5 && m.x < view.w + m.size * 0.5;
            if (leaving >= 1 || (!sat.flanked && seen && (sat.post || sat.dock.state !== "free"))) {
              sat.flanked = false;
              sat.inCrowd = true;
              sat.role = "crowd";
              return phoneSpot(sat, crowdVisible);
            }
            if (!sat.flanked) {
              sat.flanked = true;
              sat.snap = sat.placed;
              if (sat.post) phonePage.claimed.delete(sat.post.id);
              sat.post = null;
            }
            sat.inCrowd = false;
            return { ...peek, glued: true };
          }
          if (leaving >= 1) {
            // Enter the crowd from just below the fold if currently off screen.
            const offScreen = sat.motion.x < -sat.motion.size || sat.motion.x > view.w + sat.motion.size;
            if (!sat.anchor || (offScreen && sat.dock.state === "free" && !sat.inCrowd)) {
              sat.anchor = { x: sat.seat.u * view.w, y: view.h + CROWD_MARGIN * 0.9, scroll: flow.y, scrollX: flow.x };
              sat.snap = true;
            }
            sat.inCrowd = true;
            return crowdSpot(sat, crowdVisible);
          }
          sat.inCrowd = false;
        }
        // Narrow screens have no empty areas to wander in: there only the crowd adds life.
        return peek;
      }
      const pose = LANE_POSE[id];
      const isHost = host === id;
      const laneSize = clamp(gutter * 0.66, 64, 112);
      const crowdVisible = page.hero ? smoothstep(0.2, 0.9, scrollY / heroSpan) : 1;
      const joinsCrowd = crowdRole && !isHost;
      if (joinsCrowd && sat.role === "lane" && sat.dock.state === "free" && heroProgress >= 1) setAnchor(sat, sat.motion.x, sat.motion.y);
      sat.role = joinsCrowd ? "crowd" : "lane";
      const lane = joinsCrowd
        ? crowdSpot(sat, crowdVisible)
        : roam && !stillFrame
        ? roamTarget(sat, isHost, gutter, laneTop, laneHeight, laneSize)
        : {
          x: pose.side < 0 ? gutter / 2 : view.w - gutter / 2,
          y: laneTop + laneHeight * pose.fy,
          size: laneSize * (isHost ? 1 : 0.78),
          focus: isHost ? 1 : 0,
          presence: 1,
        };

      let hero = lane;
      if (page.hero && page.heroCopy) {
        const pose = HERO_POSE[id];
        const flank = Math.max(0, page.heroCopy.left);
        const size = clamp(flank * 0.34, 80, 156) * pose.size;
        const fromEdge = flank * pose.fx;
        hero = {
          x: pose.side < 0 ? fromEdge : view.w - fromEdge,
          y: page.hero.top + page.hero.height * pose.fy - scrollY,
          size,
          focus: pose.focus,
          presence: 1,
        };
      }
      const t = heroProgress;
      if (lane.crowd && t >= 1) return lane;
      return {
        x: mix(hero.x, lane.x, t),
        y: mix(hero.y, lane.y, t),
        size: mix(hero.size, lane.size, t),
        focus: mix(hero.focus, lane.focus, t),
        presence: mix(hero.presence, lane.presence, t),
        clampTop: t > 0.5,
      };
    });
  }

  // Keep a Sat off the header band and away from any logo on screen.
  function avoid(target) {
    // Posts are already clear of logos (they count as boxes) and the header fade
    // hides anything passing under the sticky header.
    if (target.posted) return target;
    const half = target.size / 2;
    if (target.clampTop) target.y = clamp(target.y, page.headerBottom + half + 14, view.h - half - 14);
    for (const zone of page.avoid) {
      const top = zone.fixed ? zone.top : zone.top - scrollY;
      const bottom = zone.fixed ? zone.bottom : zone.bottom - scrollY;
      const pad = 28;
      const overlapsX = target.x + half > zone.left - pad && target.x - half < zone.right + pad;
      const overlapsY = target.y + half > top - pad && target.y - half < bottom + pad;
      if (overlapsX && overlapsY) {
        const up = top - pad - half;
        const down = bottom + pad + half;
        target.y = Math.abs(target.y - up) < Math.abs(target.y - down) ? up : down;
      }
    }
    return target;
  }

  function placeView(view3d, sat, x, y, size, opacity, time, layerShift, extra = {}) {
    const motion = sat.motion;
    const { phase, blinks } = sat.character;
    const t = ((time % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS;
    const idle = extra.idle ?? 1;
    const floatWave = Math.sin(TAU * (t / (LOOP_SECONDS / 2) + phase)) * idle;
    const sway = Math.sin(TAU * (t / LOOP_SECONDS + phase)) * idle;
    const scale = size / BODY_UNITS;

    view3d.root.visible = opacity > 0.01 && x + size / 2 > -40 && x - size / 2 < view.w + 40
      && (!phone || (y + size > -frameBox.over && y - size < view.h + frameBox.over));
    if (!view3d.root.visible) return;
    view3d.root.position.set(x - view.w / 2 + layerShift.x, frameBox.h / 2 - (y + frameBox.off) + layerShift.y + 3.5 * scale * floatWave, 0);
    const stretch = clamp(Math.abs(motion.yV) / 2400, 0, 0.08);
    const sx = extra.sx ?? 1 - stretch * 0.6;
    const sy = extra.sy ?? 1 + stretch;
    view3d.root.scale.set(scale * sx, scale * sy, scale * (sx + 1) / 2);
    const turn = phone ? 0.3 : 0.14;
    view3d.bob.rotation.y = turn * sway + motion.gx * 0.05 + (phone ? tilt.x * 0.35 + clamp(motion.xV / 1600, -0.3, 0.3) : 0);
    view3d.bob.rotation.x = -motion.gy * 0.04 + (phone ? tilt.y * 0.25 + clamp(-motion.yV / 1800, -0.35, 0.35) : 0);
    view3d.bob.rotation.z = -0.03 * Math.cos(TAU * (t / (LOOP_SECONDS / 2) + phase)) + motion.lean;
    view3d.eyes.scale.y = 1 - 0.88 * Math.max(blinkClosure(t, blinks), extra.blink || 0);
    view3d.eyes.position.x = motion.gx * 4.5;
    view3d.eyes.position.y = EYE.y + motion.gy * 3.5;
    for (const { material } of view3d.dyes) material.opacity = opacity;
    if (!view3d.felt) return;
    view3d.felt.setScale(scale * layers.near.renderer.getPixelRatio());
    for (const [i, side] of [-1, 1].entries()) {
      view3d.felt.setEye(i, side * EYE.x + view3d.eyes.position.x, view3d.eyes.position.y, EYE.width, EYE.height * view3d.eyes.scale.y);
    }
  }

  const clock = { time: 0.6, last: performance.now() };

  // Docking: in the Sats section each Sat flies from its margin into its card's
  // icon slot and lands with a soft jelly settle; scrolling back up flies it out again.
  const FLY_IN = 1.45;
  const FLY_OUT = 1.05;
  const DROP = 0.6;
  const LAND = 1.5;
  const LIFT = 0.18;
  const STAGGER = { node: 0, script: 0.14, hash: 0.28, merkle: 0.42 };
  // Bezier handles as fractions of the viewport, shaped like the drawn arrows:
  // a leaves the start point, b arrives at the slot.
  const ARC = {
    node: { a: [0.0, 0.36], b: [-0.11, 0.3] },
    script: { a: [-0.22, -0.06], b: [0.08, -0.3] },
    hash: { a: [0.03, -0.55], b: [0.17, -0.36] },
    merkle: { a: [0.32, 0.14], b: [-0.1, 0.38] },
  };
  const easeFlight = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
  const bezier = (p0, p1, p2, p3, t) => {
    const u = 1 - t;
    return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
  };

  function slotOf(id) {
    const el = page.docks.get(id);
    if (!el || !el.isConnected) return null;
    const r = el.getBoundingClientRect();
    if (!r.width) return null;
    return { el, x: r.left + r.width / 2, y: r.top + r.height / 2, size: r.width * 0.94, top: r.top, bottom: r.bottom };
  }

  // While the 3D layer runs, the card slots stay empty: the static image is only
  // a fallback, shown again when the layer stops (still, WebGL loss, dispose).
  function setPlushHidden(sat, hidden, { fallback = false } = {}) {
    const el = page.docks.get(sat.spec.id);
    const next = fallback ? hidden : true;
    if (!el || sat.plushHidden === next) return;
    sat.plushHidden = next;
    el.style.transition = fallback ? "opacity 180ms ease-out" : "none";
    el.style.opacity = next ? "0" : "1";
  }

  function restoreAllPlush() {
    for (const sat of sats) {
      setPlushHidden(sat, false, { fallback: true });
      sat.dock.state = "free";
    }
  }

  // Wide screens dock all four together when the card row is in view; narrow
  // screens dock each Sat when its own card arrives (cards stack vertically).
  // Release happens while the cards are still on screen (near the header going
  // down, near the fold going up) so the way out can be seen; the in and out
  // thresholds are apart to avoid flicker.
  const isDocked = (sat) => sat.dock.state === "in" || sat.dock.state === "docked";
  // A card row rushing past is not called into: wait until scrolling eases.
  let scrollVel = 0;
  let lastFrameScroll = null;
  function trackScroll(delta) {
    if (lastFrameScroll !== null && delta > 0) {
      const v = (scrollY - lastFrameScroll) / delta;
      scrollVel += (v - scrollVel) * Math.min(1, delta * 10);
    }
    lastFrameScroll = scrollY;
  }
  const calm = () => Math.abs(scrollVel) < 650;
  function dockIntent(slots, wide) {
    const visible = slots.filter(Boolean);
    if (!visible.length) return sats.map((sat) => (isDocked(sat) ? "out" : "none"));
    const H = view.h;
    const head = page.headerBottom;
    if (wide) {
      const top = Math.min(...visible.map((s) => s.top));
      const docked = sats.some(isDocked);
      let intent = "none";
      if (docked) intent = top < head + H * 0.1 || top > H * 0.84 ? "out" : "in";
      else if (top < H * 0.68 && top > head + H * 0.24 && calm()) intent = "in";
      return sats.map(() => intent);
    }
    return slots.map((slot, i) => {
      if (!slot) return isDocked(sats[i]) ? "out" : "none";
      if (isDocked(sats[i])) return slot.top < head + 20 || slot.top > H * 0.92 ? "out" : "in";
      // In a horizontal card rail only the card in view calls its Sat in; a
      // docked Sat rides along with its card when the rail is swiped.
      const inView = slot.x > view.w * 0.08 && slot.x < view.w * 0.92;
      return inView && slot.top < H * 0.74 && slot.top > head + H * 0.18 && calm() ? "in" : "none";
    });
  }

  const ANTICIPATE = 0.16;
  const EXIT = 1.35;
  const EXIT_NARROW = 1.1;
  const SIDE = { node: -1, script: -1, hash: 1, merkle: 1 };
  const EXIT_SEAT = { node: { inset: 0.36, drop: 0.3 }, script: { inset: 0.7, drop: 0.52 }, hash: { inset: 0.68, drop: 0.5 }, merkle: { inset: 0.36, drop: 0.3 } };
  const easeOut = (p) => 1 - Math.pow(1 - p, 3);

  // Where a released Sat ends up: a crowd seat in the side margin, below the
  // slot when the cards leave through the top, above it when they drop away.
  function exitDestination(sat, from, wide) {
    const id = sat.spec.id;
    const W = view.w;
    const H = view.h;
    const head = page.headerBottom;
    const leavingUp = from.y < H * 0.5;
    if (wide) {
      const side = SIDE[id];
      const seat = EXIT_SEAT[id];
      const gutter = Math.max(page.contentLeft, 90);
      const x = side < 0 ? gutter * seat.inset : W - gutter * seat.inset;
      const y = leavingUp
        ? clamp(from.y + H * seat.drop, head + H * 0.2, H - 50)
        : clamp(from.y - H * seat.drop * 0.85, head + H * 0.16, H - 50);
      return { x, y, side, leavingUp };
    }
    const side = from.x < W / 2 ? -1 : 1;
    const x = side < 0 ? W * 0.12 : W * 0.88;
    // Narrow screens: a short hop, then the Sat always falls toward the edge.
    const y = Math.min(from.y + H * 0.24, H + 30);
    return { x, y, side, leavingUp: true };
  }

  function startExit(sat, slot, wide, interrupted) {
    const dock = sat.dock;
    const id = sat.spec.id;
    dock.state = "out";
    dock.wide = wide;
    dock.from = null;
    dock.cover = 0;
    // A Sat caught mid-flight leaves from where it is, without the wind-up.
    dock.t = interrupted ? ANTICIPATE : wide ? -STAGGER[id] * 0.5 : 0;
    if (interrupted) captureExit(sat, { x: dock.lastX, y: dock.lastY, size: dock.lastSize }, wide);
  }

  function captureExit(sat, from, wide) {
    const dock = sat.dock;
    const dest = exitDestination(sat, from, wide);
    dock.from = from;
    dock.dest = { ...dest, scroll: flow.y, scrollX: flow.x, depth: sat.depth };
    if (phone) {
      const post = claimPost(sat, { x: from.x, y: from.y + view.h * 0.2 });
      dock.destPost = post && Math.abs(post.y - scrollY - from.y) < view.h * 1.2 ? post : null;
      if (!dock.destPost && post) { phonePage.claimed.delete(post.id); sat.post = null; }
    }
    const H = view.h;
    const W = view.w;
    const head = page.headerBottom;
    // Pop handle: up and out, never into the header band; near the top the
    // jump turns sideways and the arc falls into the margin instead.
    const room = from.y - (head + from.size);
    const up = clamp(room, -H * 0.04, wide ? H * 0.12 : H * 0.08);
    dock.pop = { x: from.x + dest.side * W * (wide ? 0.07 : 0.1) + (room < H * 0.06 ? dest.side * W * 0.05 : 0), y: from.y - up };
    dock.settle = { x: -dest.side * W * 0.03, y: dest.leavingUp ? -H * 0.12 : H * 0.08 };
  }

  function exitPose(sat, slot, lane, delta) {
    const dock = sat.dock;
    const wide = dock.wide;
    if (dock.t < 0) {
      if (!slot) { dock.t = 0; }
      else return { x: slot.x, y: slot.y, size: slot.size, near: 1, far: 0, idle: 0.3, docked: true, pale: 0 };
    }
    if (!dock.from) {
      const s = slot || { x: dock.lastX, y: dock.lastY, size: dock.lastSize };
      // Never wind up behind the sticky header: start from just below its edge.
      captureExit(sat, { x: s.x, y: Math.max(s.y, page.headerBottom + s.size * 0.6), size: s.size }, wide);
    }
    const from = dock.from;
    if (dock.t < ANTICIPATE) {
      // Wind-up: a small squash in the slot.
      const k = Math.sin((Math.PI / 2) * (dock.t / ANTICIPATE));
      const sy = 1 - 0.14 * k;
      return { x: from.x, y: from.y + (1 - sy) * from.size * 0.5, size: from.size, near: 1, far: 0, sx: 1 + 0.1 * k, sy, idle: 0.3, pale: 0 };
    }
    const flight = wide ? EXIT : EXIT_NARROW;
    const p = clamp((dock.t - ANTICIPATE) / flight, 0, 1);
    const inCrowd = crowdRole;
    const dest = dock.dest;
    let toX;
    let toY;
    let toSize;
    let toPale;
    let toFocus;
    if (inCrowd && phone) {
      const post = dock.destPost;
      const at = post ? postAt(post, roamClock) : { x: from.x, y: view.h + 160 };
      toX = at.x; toY = at.y;
      toSize = post ? post.size : from.size;
      toPale = post ? crowdPale(post.depth) * 0.6 : 0;
      toFocus = 1;
    } else if (inCrowd) {
      toX = dest.x - (flow.x - dest.scrollX) * parallaxK(dest.depth);
      toY = dest.y - (flow.y - dest.scroll) * parallaxK(dest.depth);
      toSize = crowdSize(dest.depth);
      toPale = crowdPale(dest.depth);
      toFocus = 0;
    } else {
      toX = lane.x; toY = lane.y; toSize = lane.size; toPale = 0; toFocus = clamp(lane.focus, 0, 1);
    }
    const e = easeOut(p);
    const x = bezier(from.x, dock.pop.x, toX + dock.settle.x, toX, e);
    const y = bezier(from.y, dock.pop.y, toY + dock.settle.y, toY, e);
    const size = mix(from.size, toSize, smoothstep(0, 0.8, p));
    // Legibility: once past the pop, a Sat crossing text sinks into the far
    // layer at once instead of waiting for the scheduled blur.
    if (p > 0.08 && coversReading(dock.lastX ?? from.x, dock.lastY ?? from.y, (dock.lastSize ?? from.size) * 0.4, 6)) dock.cover = Math.min(0.85, (dock.cover || 0) + delta * 2.4);
    // Phones: a Sat flying back to its post passes behind text, never over it.
    const blur = phone ? dock.cover || 0 : (1 - toFocus) * Math.max(smoothstep(0.16, 0.8, p), dock.cover || 0);
    const pale = toPale * smoothstep(0.2, 0.95, p);
    // Pop: stretch along the jump, easing back to round.
    const k = Math.sin(Math.PI * clamp(p / 0.28, 0, 1));
    const half = size / 2;
    const under = smoothstep(page.headerBottom - 10, page.headerBottom + half, y);
    const presence = inCrowd ? under : 1;
    if (p >= 1) {
      dock.state = "free";
      const motion = sat.motion;
      if (inCrowd && !phone) setAnchor(sat, x, y);
      if (phone) { sat.seated = Boolean(dock.destPost); dock.destPost = null; }
      motion.x = x; motion.y = y; motion.size = size;
      motion.xV = motion.yV = motion.sizeV = 0;
      motion.focus = toFocus; motion.focusV = 0;
      motion.presence = presence; motion.presenceV = 0;
      sat.pale = toPale;
      return null;
    }
    return { x, y, size, near: (1 - blur) * presence, far: blur * presence, sx: 1 - 0.07 * k, sy: 1 + 0.12 * k, idle: mix(0.3, 1, p), pale };
  }

  function stepDock(sat, intent, slot, lane, delta, wide) {
    const dock = sat.dock;
    const id = sat.spec.id;
    const motion = sat.motion;
    if (intent === "in" && (dock.state === "free" || dock.state === "out") && slot) {
      const wasOut = dock.state === "out";
      let fx = motion.x;
      let fy = wasOut ? dock.lastY ?? motion.y : dock.drawY ?? motion.y;
      if (wasOut) fx = dock.lastX ?? fx;
      // A Sat parked off screen is called in from the nearest edge.
      const margin = motion.size * 0.6;
      fx = clamp(fx, -margin, view.w + margin);
      fy = clamp(fy, page.headerBottom - margin * 0.2, view.h + margin);
      const fromHere = {
        x: fx, y: fy,
        size: wasOut ? dock.lastSize ?? motion.size : motion.size,
        focus: wasOut ? 1 - (dock.lastBlur ?? 0) : clamp(motion.focus, 0, 1) * clamp(motion.presence, 0, 1),
        pale: sat.pale,
      };
      dock.state = "in";
      dock.mode = wide ? "fly" : "drop";
      dock.t = wide && !wasOut ? -STAGGER[id] : 0;
      dock.from = wide ? fromHere : { x: slot.x, y: slot.y - 150, size: slot.size, focus: 1, pale: 0 };
      dock.fadeIn = !wide;
    }
    if ((intent === "out" || intent === "none") && isDocked(sat)) {
      const flight = dock.mode === "fly" ? FLY_IN : DROP;
      startExit(sat, slot, wide, dock.state === "in" && dock.t < flight * 0.85);
    }
    if (dock.state === "free") return null;
    dock.t += delta;
    if (dock.state === "out") return exitPose(sat, slot, lane, delta);

    const W = view.w;
    const H = view.h;
    const arc = ARC[id];
    if (!slot) return null;
    const flight = dock.mode === "fly" ? FLY_IN : DROP;
    if (dock.t < 0) {
      return null;
    }
    const p = clamp(dock.t / flight, 0, 1);
    let x;
    let y;
    let size;
    let near;
    let pale = 0;
    let sx = 1;
    let sy = 1;
    let blink = 0;
    let hop = 0;
    if (dock.mode === "fly") {
      const e = easeFlight(p);
      const from = dock.from;
      x = bezier(from.x, from.x + arc.a[0] * W, slot.x + arc.b[0] * W, slot.x, e);
      y = bezier(from.y, from.y + arc.a[1] * H, slot.y + arc.b[1] * H, slot.y, e);
      // Called out of the crowd: it grows, sharpens and regains its colour early.
      size = mix(from.size, slot.size, smoothstep(0, 0.75, p));
      near = Math.max(from.focus, smoothstep(0.04, 0.34, p));
      pale = (from.pale || 0) * (1 - smoothstep(0, 0.4, p));
    } else {
      const e = p * p;
      x = slot.x;
      y = mix(dock.from.y, slot.y, e);
      size = slot.size;
      // Falls in soft, sharpening only on the last stretch above its own card.
      near = smoothstep(0.4, 0.8, p);
    }
    // Stretch along the fall just before contact.
    const fall = smoothstep(0.78, 0.97, p) * (1 - smoothstep(0.97, 1, p));
    sx = 1 - 0.05 * fall;
    sy = 1 + 0.08 * fall;

    const u = dock.t - flight;
    if (u >= 0) {
      if (dock.state === "in" && u > LAND) dock.state = "docked";
      // Damped jelly: squash on contact, then two or three softer stretch/squash
      // swings with a little hop while it stretches. Feet stay on the slot.
      const swing = 0.14 * Math.exp(-u / 0.3) * Math.cos(TAU * 2.4 * u);
      sy = 1 - swing;
      sx = 1 + swing * 0.75;
      if (u > 0.05 && u < 0.47) hop = 0.12 * slot.size * Math.sin((Math.PI * (u - 0.05)) / 0.42);
      blink = smoothstep(0.08, 0.12, u) * (1 - smoothstep(0.18, 0.24, u));
      x = slot.x;
      y = slot.y;
      size = slot.size;
      near = 1;
      pale = 0;
    }
    const feet = (1 - sy) * size * 0.5;
    const settled = u >= 0 ? smoothstep(0, LAND, u) : 0;
    // Fade out while the card slides under the sticky header.
    const underHeader = smoothstep(page.headerBottom - size * 0.1, page.headerBottom + size * 0.6, u >= 0 ? slot.y : y);
    const opacity = underHeader * (dock.fadeIn ? smoothstep(0, 0.3, p) : 1);
    return { x, y: y + feet - hop, size, near: near * opacity, far: (1 - near) * opacity, sx, sy, blink, pale, idle: mix(0.6, 0.3, settled), docked: u >= 0 };
  }

  function tintView(sat) {
    const pale = Math.round(sat.pale * 100) / 100;
    if (sat.tinted === pale) return;
    sat.tinted = pale;
    // The sharp view is never over text, so it keeps most of its colour.
    const views = [[sat.nearView, phone ? pale * 0.25 : pale], [sat.farView, pale]];
    for (const [view3d, amount] of views) {
      for (const { material, color, fade } of view3d.dyes) material.color.copy(color).lerp(white, amount * fade);
    }
  }


  let sharpOverText = 0;
  let sharpFrames = 0;
  function update(delta, still) {
    stillFrame = still;
    if (glued) {
      const docH = page.docH || document.documentElement.scrollHeight;
      frameBox.top = clamp(scrollY - frameBox.over, 0, Math.max(0, docH - frameBox.h));
      frameBox.off = scrollY - frameBox.top;
    }
    const moved = readFlow();
    if (delta > 0) {
      const follow = Math.min(1, delta * 6);
      flowVel.x += (moved.dx / delta - flowVel.x) * follow;
      flowVel.y += (moved.dy / delta - flowVel.y) * follow;
      const ease = Math.min(1, delta * 4);
      tilt.x += ((still ? 0 : tilt.tx) - tilt.x) * ease;
      tilt.y += ((still ? 0 : tilt.ty) - tilt.y) * ease;
    }
    collectVisibleRects();
    roamClock += delta * (1 + input.scrollSpeed / 700);
    input.scrollSpeed *= Math.exp(-delta * 3);
    const heroSpanNow = page.hero ? Math.max(1, page.hero.bottom - page.headerBottom) : 1;
    drawnPosts = [];
    if (phone) readBand();
    if (crowd && crowd.phone) updatePhoneCrowd(clock.time, still, page.hero ? smoothstep(0.2, 0.9, scrollY / heroSpanNow) : 1);
    else updateCrowd(clock.time, still, page.hero ? smoothstep(0.2, 0.9, scrollY / heroSpanNow) : 1);
    const wanted = roam && !still ? separate(targets().map(avoid)) : targets().map(avoid);
    const pointerActive = input.pointerX !== null && !still;
    const wide = page.contentLeft >= 104;
    const slots = still ? sats.map(() => null) : sats.map((sat) => slotOf(sat.spec.id));
    if (still) restoreAllPlush();
    else for (const sat of sats) setPlushHidden(sat, true);
    trackScroll(delta);
    const intents = still ? sats.map(() => "none") : dockIntent(slots, wide);
    sats.forEach((sat, i) => {
      const target = wanted[i];
      const motion = sat.motion;

      let shyX = 0;
      let shyY = 0;
      let lookX = roam && !still ? clamp(motion.xV / 260, -1, 1) * 0.7 + 0.3 * wave(sat.wander.look, roamClock) : (view.w / 2 - target.x) / view.w;
      let lookY = roam && !still ? clamp(-motion.yV / 300, -1, 1) * 0.6 : 0;
      if (pointerActive) {
        const dx = input.pointerX - motion.x;
        const dy = input.pointerY - motion.y;
        const dist = Math.hypot(dx, dy) || 1;
        lookX = clamp(dx / 320, -1, 1);
        lookY = clamp(-dy / 320, -1, 1);
        const reach = target.size * 1.25;
        if (dist < reach && sat.dock.state === "free") {
          const push = (1 - dist / reach) * target.size * 0.45;
          shyX = (-dx / dist) * push;
          shyY = (-dy / dist) * push;
        }
      }

      sat.lastTarget = target;
      if (sat.snap) {
        motion.x = target.x; motion.y = target.y; motion.size = target.size;
        motion.xV = motion.yV = motion.sizeV = 0;
        sat.snap = false;
        sat.seated = Boolean(target.posted || target.glued);
      }
      // On a post the Sat is part of the page: it follows the post exactly, so
      // it scrolls with the text instead of chasing it with a spring.
      if ((target.posted || target.glued) && sat.dock.state === "free" && !still) {
        if (!sat.seated && Math.hypot(motion.x - target.x, motion.y - target.y) < 3 && Math.abs(motion.size - target.size) < 3) sat.seated = true;
      } else sat.seated = false;
      if (still || !sat.placed) {
        motion.x = target.x; motion.y = target.y; motion.size = target.size;
        motion.focus = target.focus * (!target.trusted && coversReading(target.x, target.y, target.size * 0.42, 10) ? 0 : 1);
        motion.presence = target.presence;
        motion.xV = motion.yV = motion.sizeV = motion.focusV = motion.presenceV = 0;
        motion.gx = lookX; motion.gy = lookY;
        sat.placed = true;
        sat.seated = !still && Boolean(target.posted || target.glued);
      } else if (sat.seated) {
        motion.x = target.x; motion.y = target.y; motion.size = target.size;
        motion.xV = motion.yV = motion.sizeV = 0;
        motion.focus = Math.min(1, motion.focus + delta * 3);
        springStep(motion, "presence", target.presence, delta, phone ? 60 : 8, phone ? 1 : 0.9);
        const follow = Math.min(1, delta * 5);
        motion.gx += (lookX - motion.gx) * follow;
        motion.gy += (lookY - motion.gy) * follow;
        motion.lean *= 0.9;
      } else {
        const damping = sat.character.damping;
        springStep(motion, "x", target.x + shyX, delta, 26, damping);
        springStep(motion, "y", target.y + shyY, delta, 26, damping);
        springStep(motion, "size", target.size, delta, 18, 0.55);
        // Legibility rule: fade out of the sharp layer fast when the Sat (or where it is
        // heading) would cover text or a card; come back slowly once clear.
        const half = motion.size * 0.42;
        const clear = target.trusted || !coversReading(motion.x, motion.y, half, 16) && !coversReading(motion.x + motion.xV * 0.45, motion.y + motion.yV * 0.45, half, 16);
        const want = target.focus * (clear ? 1 : 0);
        motion.focus = want < motion.focus ? Math.max(want, motion.focus - delta * 16) : Math.min(want, motion.focus + delta * 2.2);
        if (roam && sat.dock.state === "free" && roamClock > sat.nextHop) {
          motion.yV -= 240;
          sat.nextHop = roamClock + 4 + runtimeRandom() * 5;
        }
        springStep(motion, "presence", target.presence, delta, phone ? 60 : 8, phone ? 1 : 0.9);
        const follow = Math.min(1, delta * 5);
        motion.gx += (lookX - motion.gx) * follow;
        motion.gy += (lookY - motion.gy) * follow;
        motion.lean += (clamp(-motion.xV / 3000, -0.18, 0.18) - motion.lean) * Math.min(1, delta * 6);
      }

      const parallax = pointerActive ? { x: (input.pointerX / view.w - 0.5), y: (input.pointerY / view.h - 0.5) } : { x: 0, y: 0 };
      const docking = still ? null : stepDock(sat, intents[i], slots[i], target, delta, wide);
      if (docking) {
        sat.dock.lastX = docking.x;
        sat.dock.lastY = docking.y;
        sat.dock.lastSize = docking.size;
        sat.dock.lastBlur = docking.far / Math.max(0.001, docking.near + docking.far);
        sat.pale = docking.pale ?? 0;
        tintView(sat);
        motion.x = docking.x; motion.y = docking.y; motion.size = docking.size;
        motion.xV = motion.yV = motion.sizeV = 0;
        motion.focus = docking.near > 0.5 ? 1 : 0;
        motion.lean *= 0.9;
        const shift = docking.docked ? { x: 0, y: 0 } : { x: parallax.x * 10, y: parallax.y * -6 };
        placeView(sat.nearView, sat, docking.x, docking.y, docking.size, docking.near, clock.time, shift, docking);
        placeView(sat.farView, sat, docking.x, docking.y, docking.size * 0.86, docking.far, clock.time, { x: 0, y: 0 }, docking);
        return;
      }
      if (sat.dock.state === "free") setPlushHidden(sat, false, { fallback: still });
      sat.pale = still ? target.pale ?? 0 : sat.pale + ((target.pale ?? 0) - sat.pale) * Math.min(1, delta * 2.5);
      tintView(sat);

      const half = motion.size / 2;
      const drawY = target.clampTop ? clamp(motion.y, page.headerBottom + half + 8, view.h - half - 8) : motion.y;
      sat.dock.drawY = drawY;
      const focus = clamp(motion.focus, 0, 1);
      const presence = clamp(motion.presence, 0, 1);
      placeView(sat.nearView, sat, motion.x, drawY, motion.size, focus * presence, clock.time, { x: parallax.x * 10, y: parallax.y * -6 });
      if (!target.trusted && focus * presence > 0.1 && coversReading(motion.x, drawY, motion.size * 0.4, 0)) sharpOverText++;
      placeView(sat.farView, sat, motion.x, drawY, motion.size * 0.86, (1 - focus) * presence, clock.time, { x: parallax.x * -14, y: parallax.y * 8 });
    });
    if (phone && !still) countPhone();
  }

  function draw() {
    sharpFrames++;
    if (glued) {
      const shift = "translate3d(0," + frameBox.top + "px,0)";
      container.style.transform = shift;
      overlay.style.transform = shift;
    }
    if (phone && crowd) {
      const inUse = (group) => group.bodies.some((body) => body.mesh.count > 0);
      drawLayer(layers.far, inUse(crowd.far) || sats.some((sat) => sat.farView.root.visible));
      drawLayer(layers.mid, inUse(crowd.mid));
      drawLayer(layers.near, sats.some((sat) => sat.nearView.root.visible));
      return;
    }
    layers.far.renderer.render(layers.far.scene, layers.far.camera);
    if (layers.mid) layers.mid.renderer.render(layers.mid.scene, layers.mid.camera);
    layers.near.renderer.render(layers.near.scene, layers.near.camera);
  }
  // Phones: an empty layer is neither rendered nor composited.
  function drawLayer(layer, used) {
    if (layer.shown !== used) {
      layer.shown = used;
      layer.canvas.style.visibility = used ? "visible" : "hidden";
    }
    if (used) layer.renderer.render(layer.scene, layer.camera);
  }

  let frameId = 0;
  let manual = false;
  let lastDraw = 0;
  let frameMs = 0;
  function frame(now) {
    frameId = 0;
    if (document.hidden || isStill() || manual) return;
    const busy = now - input.lastActive < 1200;
    const minGap = busy ? 0 : 1000 / options.idleFps - 2;
    if (now - lastDraw >= minGap) {
      const delta = Math.min(0.05, (now - clock.last) / 1000);
      clock.last = now;
      clock.time += delta;
      const started = performance.now();
      update(delta, false);
      draw();
      frameMs = frameMs * 0.9 + (performance.now() - started) * 0.1;
      lastDraw = now;
    }
    frameId = requestAnimationFrame(frame);
  }

  function renderStill() {
    clock.time = 0.6;
    update(0, true);
    draw();
  }

  function start() {
    if (isStill()) {
      cancelAnimationFrame(frameId);
      frameId = 0;
      renderStill();
      return;
    }
    clock.last = performance.now();
    if (!frameId) frameId = requestAnimationFrame(frame);
  }

  let lastHost = null;
  let stillQueued = 0;
  function onScroll() {
    const dy = scrollY - input.lastScrollY;
    input.lastScrollY = scrollY;
    input.scrollSpeed = Math.min(3000, input.scrollSpeed + Math.abs(dy) * 6);
    input.lastActive = performance.now();
    if (isStill()) {
      const host = currentHost();
      // Phones: the canvases move with the page, so a still frame must follow it.
      if (phone) {
        if (!stillQueued) stillQueued = requestAnimationFrame(() => { stillQueued = 0; if (isStill()) renderStill(); });
      } else if (host !== lastHost || (page.hero && scrollY < page.hero.bottom + view.h)) requestAnimationFrame(renderStill);
      lastHost = host;
      return;
    }
    // Content drags the Sats a little before their spring pulls them back; on a
    // pinned track the content moves sideways, so the drag does too. On phones
    // the Sats sit on page posts and scroll with the content instead.
    if (phone) return;
    const moved = readFlow();
    for (const sat of sats) {
      const k = sat.role === "crowd" || sat.inCrowd ? 1.5 : 5;
      sat.motion.yV -= clamp(moved.dy, -120, 120) * k;
      // The host keeps its margin column; only crowd members drift with the track.
      sat.motion.xV -= clamp(moved.dx, -120, 120) * (sat.role === "crowd" || sat.inCrowd ? k * 0.6 : 0);
    }
  }
  function onPointer(event) {
    if (event.pointerType === "touch") return;
    input.pointerX = event.clientX;
    input.pointerY = event.clientY;
    input.lastActive = performance.now();
  }
  function onPointerLeave() {
    input.pointerX = input.pointerY = null;
  }
  let resizeTimer = 0;
  function onResize() {
    if (phone && innerWidth === view.w && Math.abs(innerHeight - view.h) < 160 && document.documentElement.scrollHeight === page.docH) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      measure();
      if (isStill()) renderStill();
    }, 120);
  }
  // Phones: layout can change without the page height changing (fonts, a tab, a
  // control revealed by script), which ResizeObserver does not report.
  let refreshTimer = 0;
  function refreshPhone(delay) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      measurePhone();
      if (isStill()) renderStill();
    }, delay);
  }
  const onPhoneClick = () => refreshPhone(400);
  const onPhoneLoad = () => refreshPhone(250);
  function onVisibility() {
    if (!document.hidden) start();
  }
  function onContextLost(event) {
    event.preventDefault();
    cancelAnimationFrame(frameId);
    frameId = 0;
    container.hidden = true;
    overlay.hidden = true;
    restoreAllPlush();
  }

  const resizeObserver = new ResizeObserver(onResize);
  resizeObserver.observe(document.body);
  const motionObserver = new MutationObserver(start);
  motionObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });
  motionQuery.addEventListener("change", start);
  addEventListener("scroll", onScroll, { passive: true });
  addEventListener("resize", onResize);
  addEventListener("pointermove", onPointer, { passive: true });
  document.addEventListener("pointerleave", onPointerLeave);
  document.addEventListener("visibilitychange", onVisibility);
  near.addEventListener("webglcontextlost", onContextLost);
  far.addEventListener("webglcontextlost", onContextLost);
  if (midCanvas) midCanvas.addEventListener("webglcontextlost", onContextLost);
  if (useTilt) addEventListener("deviceorientation", onOrientation, { passive: true });
  if (phone) {
    document.addEventListener("click", onPhoneClick);
    if (document.readyState === "complete") onPhoneLoad();
    else addEventListener("load", onPhoneLoad, { once: true });
    document.fonts?.ready.then(() => refreshPhone(120));
  }

  measure();
  // Phones: the crowd is not drawn in the hero, so its shaders would compile in the
  // middle of the first swipe. Build every program while the page is still.
  if (phone && !isStill()) {
    const hidden = [];
    for (const group of crowd ? crowd.groups : []) {
      for (const mesh of [...group.bodies.map((body) => body.mesh), group.eyes]) mesh.setColorAt(0, white);
    }
    for (const sat of sats) {
      for (const view3d of [sat.nearView, sat.farView]) {
        if (!view3d.root.visible) hidden.push(view3d.root);
        view3d.root.visible = true;
      }
    }
    // One real draw per layer: three.js checks and links a program on first use, not
    // in compile(). The canvases are redrawn right after, so nothing shows.
    for (const group of crowd ? crowd.groups : []) for (const body of group.bodies) body.mesh.count = 1;
    for (const layer of Object.values(layers)) {
      layer.scene.traverse((object) => { object.frustumCulled = false; });
      layer.renderer.render(layer.scene, layer.camera);
      layer.scene.traverse((object) => { object.frustumCulled = !object.isInstancedMesh; });
      layer.renderer.clear();
    }
    for (const group of crowd ? crowd.groups : []) for (const body of group.bodies) body.mesh.count = 0;
    for (const root of hidden) root.visible = false;
  }
  lastHost = currentHost();
  start();

  return {
    stats() {
      const info = (layer) => ({ calls: layer.renderer.info.render.calls, triangles: layer.renderer.info.render.triangles, pixelRatio: layer.renderer.getPixelRatio() });
      return { near: info(layers.near), far: info(layers.far), mid: layers.mid ? info(layers.mid) : null, tilt: useTilt, frameMs: Number(frameMs.toFixed(2)), still: isStill(), host: currentHost(), gutter: Math.round(page.contentLeft), mode: options.mode, crowd: crowd ? crowd.members.length : 0, sharpOverText, framesDrawn: sharpFrames, docks: sats.map((s) => s.spec.id + ":" + s.dock.state + (s.plushHidden ? "*" : "")).join(" "), motion: sats.map((s) => [s.spec.id, Math.round(s.motion.x), Math.round(s.motion.y), Math.round(s.motion.size), Number(s.motion.focus.toFixed(2)), s.role || "-"]), live: visibleRects.length, posts: phone ? { total: phonePage.posts.length, clear: phonePage.posts.filter((p) => p.cls === "clear").length, mid: phonePage.posts.filter((p) => p.cls === "mid").length, far: phonePage.posts.filter((p) => p.cls === "far").length, drawn: drawnPosts.length, claimed: [...phonePage.claimed.values()] } : null, measures, counters: { ...counters }, named: sats.map((s) => ({ id: s.spec.id, post: s.post ? Math.round(s.post.y) : null, seated: Boolean(s.seated), ty: s.lastTarget ? Math.round(s.lastTarget.y) : null, my: Math.round(s.motion.y), dock: s.dock.state, role: s.role || "-", inCrowd: Boolean(s.inCrowd) })), scroll: Math.round(scrollY), frameTop: frameBox.top };
    },
    resetCounters() {
      Object.assign(counters, { pairs: 0, overText: 0, overBoxes: 0, frames: 0, worst: null });
      delete counters.log;
    },
    renderAt(seconds) {
      clock.time = seconds;
      update(0, true);
      draw();
    },
    remeasure: measure,
    // Debug: distance from a page point to the nearest measured text and box.
    clearanceAt: (x, y) => ({ text: clearance(phonePage.text, x, y, 200), box: clearance(phonePage.boxes, x, y, 200), docH: page.docH }),
    // Deterministic stepping for frame captures; stops the rAF loop.
    step(seconds) {
      manual = true;
      clock.time += seconds;
      update(seconds, false);
      draw();
    },
    dispose() {
      cancelAnimationFrame(frameId);
      clearTimeout(resizeTimer);
      clearTimeout(refreshTimer);
      document.removeEventListener("click", onPhoneClick);
      removeEventListener("load", onPhoneLoad);
      resizeObserver.disconnect();
      motionObserver.disconnect();
      motionQuery.removeEventListener("change", start);
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", onResize);
      removeEventListener("pointermove", onPointer);
      document.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibility);
      if (useTilt) removeEventListener("deviceorientation", onOrientation);
      for (const sat of sats) {
        sat.geometry.dispose();
        sat.undercoat.dispose();
        sat.nearView.felt.dispose();
        for (const { material } of [...sat.nearView.dyes, ...sat.farView.dyes]) material.dispose();
      }
      eyeGeometry.dispose();
      restoreAllPlush();
      overlay.remove();
      if (crowd) {
        for (const group of crowd.groups) {
          for (const body of group.bodies) { body.geometry.dispose(); body.mesh.dispose(); }
          group.eyes.dispose();
          group.bodyMaterial.dispose();
          group.eyeMaterial.dispose();
        }
      }
      for (const layer of Object.values(layers)) {
        layer.scene.environment?.dispose();
        layer.renderer.dispose();
        layer.canvas.remove();
      }
    },
  };
}
