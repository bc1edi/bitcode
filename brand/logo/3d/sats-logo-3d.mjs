import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";

// Same geometry, colours and idle behaviour as the flat marks in desktop/ui/marks.js
// (viewBox 0 0 100 104, body centred on 50,52), extruded into soft vinyl toys.
export const SATS = [
  { id: "node", color: "#3297ff", shape: "circle" },
  { id: "script", color: "#f7931a", shape: "square" },
  { id: "hash", color: "#b6f500", shape: "hex" },
  { id: "merkle", color: "#c96bff", shape: "diamond" },
];

export const THEMES = {
  light: { background: "#f4f4f1", shadow: 0.2 },
  dark: { background: "#0f0f0f", shadow: 0.55 },
  transparent: { background: null, shadow: 0.2 },
};

export const LOOP_SECONDS = 8;
const SPACING = 118;
const BEVEL_SIZE = 7;
const BEVEL_THICKNESS = 11;
const CORE_DEPTH = 8;
const FRONT_Z = CORE_DEPTH / 2 + BEVEL_THICKNESS;
const FLOOR_Y = -54;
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

function roundedPolygonShape(points, radius) {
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

function bodyGeometry(kind) {
  const geometry = new THREE.ExtrudeGeometry(bodyShape(kind), {
    depth: CORE_DEPTH,
    bevelEnabled: true,
    bevelThickness: BEVEL_THICKNESS,
    bevelSize: BEVEL_SIZE,
    bevelSegments: 14,
    curveSegments: 72,
  });
  return geometry;
}

function contactShadowTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  gradient.addColorStop(0, "rgba(0,0,0,1)");
  gradient.addColorStop(0.45, "rgba(0,0,0,0.45)");
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

function buildSat(spec, eyeGeometry, eyeMaterial, shadowTexture) {
  const root = new THREE.Group();
  root.name = "sat-" + spec.id;

  const bob = new THREE.Group();
  root.add(bob);

  const bodyMaterial = new THREE.MeshPhysicalMaterial({
    color: spec.color,
    roughness: 0.5,
    clearcoat: 0.35,
    clearcoatRoughness: 0.32,
  });
  const body = new THREE.Mesh(bodyGeometry(spec.shape), bodyMaterial);
  body.name = spec.id + "-body";
  body.position.z = -CORE_DEPTH / 2;
  bob.add(body);

  const eyes = new THREE.Group();
  eyes.name = spec.id + "-eyes";
  eyes.position.set(0, 2, FRONT_Z - 0.4);
  bob.add(eyes);
  for (const x of [-13, 13]) {
    const eye = new THREE.Mesh(eyeGeometry, eyeMaterial);
    eye.position.x = x;
    eye.scale.z = 0.42;
    eyes.add(eye);
  }

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(96, 34),
    new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false, opacity: 0.2 }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = FLOOR_Y;
  shadow.renderOrder = -1;
  root.add(shadow);

  return { spec, root, bob, eyes, shadow };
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

function blinkClosure(t, blinks) {
  return blinks.reduce((closed, at) => Math.max(closed, smoothstep(0.13, 0.0, loopDistance(t, at))), 0);
}

function gazeAt(t) {
  const left = pulse(t, 2.0, 3.1, 0.25);
  const right = pulse(t, 4.6, 5.8, 0.25);
  const up = pulse(t, 6.6, 7.4, 0.3);
  return { x: (right - left) * 4.5, y: up * 3 };
}

export function createSatsLogo(canvas, { theme = "light", pixelRatio = 1, preserveDrawingBuffer = false, only = null } = {}) {
  const specs = only ? SATS.filter((spec) => spec.id === only) : SATS;
  if (!specs.length) throw new Error("Unknown Sat: " + only);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer });
  renderer.setPixelRatio(pixelRatio);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.5;

  const key = new THREE.DirectionalLight("#ffffff", 1.35);
  key.position.set(-220, 380, 520);
  scene.add(key);
  const rim = new THREE.DirectionalLight("#ffffff", 0.7);
  rim.position.set(300, 160, -300);
  scene.add(rim);
  scene.add(new THREE.HemisphereLight("#ffffff", "#d8d6cf", 0.25));

  const logo = new THREE.Group();
  logo.name = only ? "bitcode-sat-" + only : "bitcode-sats";
  scene.add(logo);

  const eyeGeometry = new THREE.CapsuleGeometry(6, 10, 12, 32);
  const eyeMaterial = new THREE.MeshPhysicalMaterial({ color: EYE_INK, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.08 });
  const shadowTexture = contactShadowTexture();

  const sats = specs.map((spec, i) => {
    const sat = buildSat(spec, eyeGeometry, eyeMaterial, shadowTexture);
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
    renderer.setClearColor(0x000000, 0);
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
      sat.bob.rotation.y = 0.12 * sway;
      sat.bob.rotation.z = -0.025 * Math.cos(TAU * (t / (LOOP_SECONDS / 2) + phase));
      const squash = 0.012 * Math.cos(TAU * (t / (LOOP_SECONDS / 2) + phase));
      sat.bob.scale.set(1 + squash, 1 - squash, 1);

      const closure = blinkClosure(t, blinks);
      sat.eyes.scale.y = 1 - 0.88 * closure;
      sat.eyes.position.x = gaze.x;
      sat.eyes.position.y = 2 + gaze.y;

      const lift = (sat.bob.position.y + 3.5) / 7;
      sat.shadow.scale.setScalar(1.06 - 0.1 * lift);
      sat.shadow.material.opacity = (THEMES[currentTheme] || THEMES.light).shadow * (1.1 - 0.3 * lift);
    }
  }

  // Exports carry the Sats at rest, without the contact-shadow planes.
  async function withRestPose(exportScene) {
    for (const sat of sats) {
      sat.bob.position.set(0, 0, 0);
      sat.bob.rotation.set(0, 0, 0);
      sat.bob.scale.set(1, 1, 1);
      sat.eyes.scale.y = 1;
      sat.eyes.position.set(0, 2, FRONT_Z - 0.4);
      sat.root.remove(sat.shadow);
    }
    try {
      return await exportScene();
    } finally {
      for (const sat of sats) sat.root.add(sat.shadow);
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
