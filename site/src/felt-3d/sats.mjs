import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { createFelt } from "./felt.mjs";
import { createPatch } from "./patch.mjs";
import { clamp, mulberry32, smoothstep } from "./maths.mjs";

// The four Sats of brand/logo/3d in tennis-ball felt: body, eyes, blinks and the turn given by hand.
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
const FELT_SEED = 21;
const PATCH_Z = -(FRONT_Z - 2);
const EYE = { x: 13, y: 2, width: 12, height: 22 };
const LOOP_SECONDS = 8;
const TAU = Math.PI * 2;
const BLINKS = { node: [1.1, 5.4], script: [2.5, 2.78], hash: [3.9, 7.3], merkle: [0.4, 6.1, 6.38] };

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

function bodyGeometry(kind, inset) {
  const extruded = new THREE.ExtrudeGeometry(bodyShape(kind), {
    depth: CORE_DEPTH,
    bevelEnabled: true,
    bevelThickness: BEVEL_THICKNESS - inset,
    bevelSize: BEVEL_SIZE - inset,
    bevelSegments: 6,
    curveSegments: 28,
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

const loopDistance = (a, b) => {
  const d = Math.abs(a - b) % LOOP_SECONDS;
  return Math.min(d, LOOP_SECONDS - d);
};
const blinkClosure = (t, blinks) => blinks.reduce((c, at) => Math.max(c, smoothstep(0.13, 0, loopDistance(t, at))), 0);


export function createSat(spec, fibres, cloth) {
  const body = bodyGeometry(spec.shape, FELT_INSET);
  const patch = createPatch(spec.id, cloth);
  patch.group.position.z = PATCH_Z;
  patch.group.rotation.y = Math.PI;
  const felt = createFelt(body, spec.color, {
    count: fibres,
    random: mulberry32(FELT_SEED),
    keepsClear: ({ x, y, z }) => z < 0 && patch.covers(-x, y),
  });
  const bodyMaterial = new THREE.MeshStandardMaterial({ color: new THREE.Color(spec.color).multiplyScalar(0.82), roughness: 1, fog: false });
  const eyeMaterial = new THREE.MeshPhysicalMaterial({ color: EYE_INK, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.08, fog: false });
  const root = new THREE.Group();
  const eyes = new THREE.Group();
  const eyeGeometry = new THREE.CapsuleGeometry(6, 10, 6, 16);
  eyes.position.set(0, EYE.y, FRONT_Z - 0.4);
  for (const x of [-EYE.x, EYE.x]) {
    const eye = new THREE.Mesh(eyeGeometry, eyeMaterial);
    eye.position.x = x;
    eye.scale.z = 0.42;
    eyes.add(eye);
  }
  root.add(new THREE.Mesh(body, bodyMaterial), felt.mesh, eyes, patch.group);
  return {
    id: spec.id,
    root,
    bodyUnits: BODY_UNITS,
    // gaze: where the Sat looks, -1 to 1 on both axes.
    setFace(time, gaze, devicePxPerUnit) {
      const loop = time % LOOP_SECONDS;
      eyes.scale.y = 1 - 0.88 * blinkClosure(loop, BLINKS[spec.id]);
      eyes.position.x = clamp(gaze.x, -1, 1) * 4.5;
      eyes.position.y = EYE.y + clamp(gaze.y, -1, 1) * 3.5;
      felt.setScale(devicePxPerUnit);
      [-1, 1].forEach((side, i) => felt.setEye(i, side * EYE.x + eyes.position.x, eyes.position.y, EYE.width, EYE.height * eyes.scale.y));
    },
  };
}

const SCREEN_UP = new THREE.Vector3(0, 1, 0);
const SCREEN_RIGHT = new THREE.Vector3(1, 0, 0);
const REST_SECONDS = 2.4;

// A turn given by hand: it follows the pointer, coasts when released, then faces the reader again.
export function createTurn() {
  const pose = new THREE.Quaternion();
  const step = new THREE.Quaternion();
  const front = new THREE.Quaternion();
  const speed = { x: 0, y: 0 };
  let held = false;
  let idle = REST_SECONDS;
  const rotate = (x, y) => {
    pose.premultiply(step.setFromAxisAngle(SCREEN_UP, x)).premultiply(step.setFromAxisAngle(SCREEN_RIGHT, y)).normalize();
  };
  return {
    pose,
    get held() { return held; },
    get resting() { return !held && idle >= REST_SECONDS && pose.angleTo(front) < 0.01; },
    grab() { held = true; idle = 0; speed.x = speed.y = 0; },
    drag(x, y, seconds) {
      idle = 0;
      rotate(x, y);
      const share = seconds > 0 ? 0.6 : 0;
      speed.x += (x / Math.max(seconds, 0.004) - speed.x) * share;
      speed.y += (y / Math.max(seconds, 0.004) - speed.y) * share;
    },
    release(still) { held = false; if (still) speed.x = speed.y = 0; },
    update(delta) {
      if (held) return;
      idle += delta;
      const brake = Math.exp(-2.2 * delta);
      speed.x = clamp(speed.x, -14, 14) * brake;
      speed.y = clamp(speed.y, -14, 14) * brake;
      if (Math.hypot(speed.x, speed.y) > 0.02) rotate(speed.x * delta, speed.y * delta);
      if (idle > REST_SECONDS) pose.slerp(front, 1 - Math.exp(-3 * delta));
    },
  };
}
