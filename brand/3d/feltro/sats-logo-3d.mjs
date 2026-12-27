import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { createFeltMaps } from "./felt-maps.mjs";
import { createPatch } from "./sewn-patch.mjs";
import { createStrands } from "./strands.mjs";
import { FELTRO_3D } from "../../dist/3d/materials.mjs";
import { contactShadow, createStudio, feltMaterial, LOOP_SECONDS, THEMES } from "./studio.mjs";

// Same geometry, colours and idle behaviour as the flat marks in desktop/ui/marks.js
// (viewBox 0 0 100 104, body centred on 50,52), extruded into toys covered in tennis-ball felt.
export const SATS = [
  { id: "node", color: FELTRO_3D.color.satNode, shape: "circle" },
  { id: "script", color: FELTRO_3D.color.satScript, shape: "square" },
  { id: "hash", color: FELTRO_3D.color.satHash, shape: "hex" },
  { id: "merkle", color: FELTRO_3D.color.satMerkle, shape: "diamond" },
];

const SPACING = 118;
const BEVEL_SIZE = 7;
const BEVEL_THICKNESS = 11;
const CORE_DEPTH = 8;
const FRONT_Z = CORE_DEPTH / 2 + BEVEL_THICKNESS;
const FLOOR_Y = -54;
const FELT_LENGTH = 1.9;
// The solid under the felt is thinner by this much, so the felted Sat keeps the outline of the smooth one.
const FELT_INSET = 1.2;
const FELT_TILE = 30;
// Half of the patch is sunk in the back, so that its rim rises from the felt.
const PATCH_Z = -(FRONT_Z - 1.2);
const EYE = { x: 13, y: 2, width: 12, height: 22 };
const EYE_INK = "#0b0e11";

const toLocal = ([x, y]) => [x - 50, 52 - y];

const POLYGONS = {
  hex: { points: [[50, 12], [85, 32], [85, 72], [50, 92], [15, 72], [15, 32]], stroke: 8 },
  diamond: { points: [[50, 10], [90, 52], [50, 94], [10, 52]], stroke: 10 },
};

function insetConvexPolygon(points, distance) {
  const count = points.length;
  const offsetLines = points.map((p, i) => {
    const q = points[(i + 1) % count];
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const len = Math.hypot(dx, dy);
    const inward = [-dy / len, dx / len];
    return { p: [p[0] + inward[0] * distance, p[1] + inward[1] * distance], d: [dx, dy] };
  });
  return offsetLines.map((line, i) => {
    const prev = offsetLines[(i - 1 + count) % count];
    const cross = prev.d[0] * line.d[1] - prev.d[1] * line.d[0];
    const t = ((line.p[0] - prev.p[0]) * line.d[1] - (line.p[1] - prev.p[1]) * line.d[0]) / cross;
    return [prev.p[0] + prev.d[0] * t, prev.p[1] + prev.d[1] * t];
  });
}

export function roundedPolygonShape(points, radius) {
  const shape = new THREE.Shape();
  const count = points.length;
  points.forEach((corner, i) => {
    const prev = points[(i - 1 + count) % count];
    const next = points[(i + 1) % count];
    const toward = (from, to) => {
      const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
      const r = Math.min(radius, len / 2);
      return [from[0] + ((to[0] - from[0]) / len) * r, from[1] + ((to[1] - from[1]) / len) * r];
    };
    const entry = toward(corner, prev);
    const exit = toward(corner, next);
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
    shape.absarc(0, 0, 38 - BEVEL_SIZE, 0, Math.PI * 2, false);
    return shape;
  }
  if (kind === "square") {
    const half = 36 - BEVEL_SIZE;
    const radius = 18 - BEVEL_SIZE;
    const corners = [[-half, -half], [half, -half], [half, half], [-half, half]];
    return roundedPolygonShape(corners, radius);
  }
  const { points, stroke } = POLYGONS[kind];
  const outline = counterClockwise(points.map(toLocal));
  // The SVG stroke grows the outline by stroke/2; the bevel then grows it by BEVEL_SIZE.
  const core = insetConvexPolygon(outline, BEVEL_SIZE - stroke / 2);
  return roundedPolygonShape(core, 6);
}

function smoothBody(kind, inset) {
  const extruded = new THREE.ExtrudeGeometry(bodyShape(kind), {
    depth: CORE_DEPTH,
    steps: 2,
    bevelEnabled: true,
    bevelThickness: BEVEL_THICKNESS - inset,
    bevelSize: BEVEL_SIZE - inset,
    bevelSegments: 14,
    curveSegments: 72,
  });
  extruded.translate(0, 0, -CORE_DEPTH / 2);
  extruded.deleteAttribute("uv");
  extruded.deleteAttribute("normal");
  const geometry = mergeVertices(extruded, 1e-3);
  geometry.computeVertexNormals();
  const { position, normal } = geometry.attributes;
  const faceZ = FRONT_Z - inset;
  for (let i = 0; i < position.count; i++) {
    const z = position.getZ(i);
    if (Math.abs(z) > faceZ - 1e-3) normal.setXYZ(i, 0, 0, Math.sign(z));
  }
  return geometry;
}

// For the exported models: UVs that unroll the front over the rounded rim and down the side, so the felt
// map tiles without seams or stretching. Front and back meet halfway along the side, where they mirror.
function texturedBody(kind) {
  const geometry = smoothBody(kind, 0);
  const { position, normal } = geometry.attributes;
  const rimRadius = (BEVEL_SIZE + BEVEL_THICKNESS) / 2;
  const uvs = [];
  for (let i = 0; i < position.count; i++) {
    const tilt = Math.acos(Math.min(1, Math.abs(normal.getZ(i))));
    const side = Math.max(0, CORE_DEPTH / 2 - Math.abs(position.getZ(i)));
    const unrolled = rimRadius * (tilt - Math.sin(tilt)) + side;
    const outward = Math.hypot(normal.getX(i), normal.getY(i)) || 1;
    uvs.push(
      (position.getX(i) + (normal.getX(i) / outward) * unrolled) / FELT_TILE,
      (position.getY(i) + (normal.getY(i) / outward) * unrolled) / FELT_TILE,
    );
  }
  return geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
}

// The two shapes every Sat has for eyes, shared by all of them.
export const createEyes = () => ({
  geometry: new THREE.CapsuleGeometry(6, 10, 12, 32),
  material: new THREE.MeshPhysicalMaterial({ color: EYE_INK, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.08 }),
});

export function buildSat(spec, { geometry: eyeGeometry, material: eyeMaterial }, pile = {}) {
  const root = new THREE.Group();
  root.name = "sat-" + spec.id;

  const bob = new THREE.Group();
  root.add(bob);

  const undercoat = new THREE.MeshStandardMaterial({ color: new THREE.Color(spec.color).multiplyScalar(0.82), roughness: 1 });
  const body = new THREE.Mesh(smoothBody(spec.shape, FELT_INSET), undercoat);
  body.name = spec.id + "-body";
  bob.add(body);
  const patch = createPatch(spec.id);
  patch.group.position.z = PATCH_Z;
  patch.group.rotation.y = Math.PI;
  bob.add(patch.group);
  const felt = createStrands(body.geometry, spec.color, {
    length: FELT_LENGTH, density: 24, rootShade: 0.66, ...pile, keepsClear: (x, y, z) => z < 0 && patch.covers(-x, y),
  });
  body.add(felt.mesh);

  const eyes = new THREE.Group();
  eyes.name = spec.id + "-eyes";
  eyes.position.set(0, EYE.y, FRONT_Z - 0.4);
  bob.add(eyes);
  for (const x of [-EYE.x, EYE.x]) {
    const eye = new THREE.Mesh(eyeGeometry, eyeMaterial);
    eye.position.x = x;
    eye.scale.z = 0.42;
    eyes.add(eye);
  }

  const shadow = contactShadow(96, 34, FLOOR_Y);
  root.add(shadow);

  return { spec, root, bob, body, felt, patch, eyes, shadow };
}

// Per-Sat choreography over one seamless loop: phase offsets keep the row
// from moving in lockstep, blink times echo the staggered CSS blink delays.
const CHOREOGRAPHY = {
  node: { phase: 0.0, blinks: [1.1, 5.4] },
  script: { phase: 0.18, blinks: [2.5, 2.78] },
  hash: { phase: 0.41, blinks: [3.9, 7.3] },
  merkle: { phase: 0.63, blinks: [0.4, 6.1, 6.38] },
};

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const loopDistance = (a, b) => {
  const d = Math.abs(a - b) % LOOP_SECONDS;
  return Math.min(d, LOOP_SECONDS - d);
};
const pulse = (t, start, end, ramp) => smoothstep(start - ramp, start, t) * (1 - smoothstep(end, end + ramp, t));
const TAU = Math.PI * 2;
// One turn that rests on the back: a slow start, then a little past the mark and back.
const settle = (a, b, t) => smoothstep(a, b, t) + 0.05 * Math.sin(Math.PI * Math.min(1, Math.max(0, (t - b + 0.35) / 0.9)));
const turnAt = (t) => Math.PI * (settle(0.9, 2.5, t) + settle(4.7, 6.3, t));

function blinkClosure(t, blinks) {
  return blinks.reduce((closed, at) => Math.max(closed, smoothstep(0.13, 0.0, loopDistance(t, at))), 0);
}

function gazeAt(t) {
  const left = pulse(t, 2.0, 3.1, 0.25);
  const right = pulse(t, 4.6, 5.8, 0.25);
  const up = pulse(t, 6.6, 7.4, 0.3);
  return { x: (right - left) * 4.5, y: up * 3 };
}

export function createSatsLogo(canvas, { theme = "light", pixelRatio = 1, preserveDrawingBuffer = false, only = null, yaw = 0, turning = false } = {}) {
  const specs = only ? SATS.filter((spec) => spec.id === only) : SATS;
  if (!specs.length) throw new Error("Unknown Sat: " + only);
  const { renderer, scene } = createStudio(canvas, { pixelRatio, preserveDrawingBuffer });

  const logo = new THREE.Group();
  logo.name = only ? "bitcode-sat-" + only : "bitcode-sats";
  scene.add(logo);

  const eyeParts = createEyes();

  const sats = specs.map((spec, i) => {
    const sat = buildSat(spec, eyeParts);
    sat.root.position.x = (i - (specs.length - 1) / 2) * SPACING;
    logo.add(sat.root);
    return sat;
  });

  const camera = new THREE.PerspectiveCamera(12, 1, 10, 8000);
  camera.position.set(0, 95, 820);
  camera.lookAt(0, -6, 0);

  let pointerGaze = null;

  function setTheme(name) {
    const preset = THEMES[name] || THEMES.light;
    scene.background = preset.background ? new THREE.Color(preset.background) : null;
    for (const sat of sats) sat.shadow.material.opacity = preset.shadow;
  }

  function resize(width, height) {
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    const rowWidth = SPACING * (specs.length - 1) + (specs.length === 1 ? 150 : 230);
    const halfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const fitWidth = rowWidth / 2 / halfFov / camera.aspect;
    const fitHeight = (specs.length === 1 ? 150 : 190) / 2 / halfFov;
    const distance = Math.max(fitWidth, fitHeight);
    camera.position.set(0, distance * 0.115, distance);
    camera.lookAt(0, -6, 0);
    camera.updateProjectionMatrix();
  }

  function pose(seconds) {
    const t = ((seconds % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS;
    const gaze = pointerGaze || gazeAt(t);
    for (const sat of sats) {
      const { phase, blinks } = CHOREOGRAPHY[sat.spec.id];
      const float = Math.sin(TAU * (t / (LOOP_SECONDS / 2) + phase));
      const sway = Math.sin(TAU * (t / LOOP_SECONDS + phase));
      sat.bob.position.y = 3.5 * float;
      sat.bob.rotation.y = yaw + 0.12 * sway + (turning ? turnAt(t) : 0);
      sat.bob.rotation.z = -0.025 * Math.cos(TAU * (t / (LOOP_SECONDS / 2) + phase));
      const squash = 0.012 * Math.cos(TAU * (t / (LOOP_SECONDS / 2) + phase));
      sat.bob.scale.set(1 + squash, 1 - squash, 1);

      const closure = blinkClosure(t, blinks);
      sat.eyes.scale.y = 1 - 0.88 * closure;
      sat.eyes.position.x = gaze.x;
      sat.eyes.position.y = EYE.y + gaze.y;
      [-EYE.x, EYE.x].forEach((x, side) =>
        sat.felt.setEye(side, x + gaze.x, EYE.y + gaze.y, EYE.width, EYE.height * sat.eyes.scale.y, 0),
      );

      const lift = (sat.bob.position.y + 3.5) / 7;
      sat.shadow.scale.setScalar(1.06 - 0.1 * lift);
      sat.shadow.material.opacity = (THEMES[currentTheme] || THEMES.light).shadow * (1.1 - 0.3 * lift);
    }
  }

  // Exports carry the Sats at rest, without the contact-shadow planes. The strands are
  // replaced by the felt material, see studio.mjs.
  async function withRestPose(exportScene) {
    const maps = createFeltMaps();
    const strandBodies = sats.map(({ body }) => ({ geometry: body.geometry, material: body.material }));
    for (const sat of sats) {
      sat.bob.position.set(0, 0, 0);
      sat.bob.rotation.set(0, 0, 0);
      sat.bob.scale.set(1, 1, 1);
      sat.eyes.scale.y = 1;
      sat.eyes.position.set(0, EYE.y, FRONT_Z - 0.4);
      sat.root.remove(sat.shadow);
      sat.body.remove(sat.felt.mesh);
      sat.body.geometry = texturedBody(sat.spec.shape);
      sat.body.material = feltMaterial(sat.spec.id, sat.spec.color, maps);
    }
    const restorePatches = sats.map(({ patch }) => patch.useModelMaterials(maps));
    try {
      return await exportScene();
    } finally {
      for (const restore of restorePatches) restore();
      sats.forEach((sat, i) => {
        sat.root.add(sat.shadow);
        sat.body.add(sat.felt.mesh);
        Object.assign(sat.body, strandBodies[i]);
      });
    }
  }

  let currentTheme = theme;
  setTheme(theme);

  return {
    renderer,
    scene,
    camera,
    logo,
    resize,
    setTheme(name) {
      currentTheme = name;
      setTheme(name);
    },
    setPointerGaze(normalized) {
      pointerGaze = normalized ? { x: normalized.x * 5, y: normalized.y * 4 } : null;
    },
    render(seconds) {
      pose(seconds);
      renderer.render(scene, camera);
    },
    async exportGLB() {
      return withRestPose(() => new GLTFExporter().parseAsync(logo, { binary: true, onlyVisible: true }));
    },
    exportThreeJSON() {
      return withRestPose(() => logo.toJSON());
    },
  };
}
