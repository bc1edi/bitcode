import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import markSvg from "../../logo/mark.svg";
import markInkSvg from "../../logo/mark-ink.svg";
import terminalSvg from "../../logo/terminal.svg";
import terminalOnDarkSvg from "../../logo/terminal-on-dark.svg";
import wordmarkSvg from "../../logo/wordmark.svg";
import { createFeltMaps } from "./felt-maps.mjs";
import { cushion, outlineField, splitAt } from "./felt-solid.mjs";
import { createStrands } from "./strands.mjs";
import { boundsOf, readOutlines } from "./svg-outlines.mjs";
import { contactShadow, createStudio, feltMaterial, isDark, LOOP_SECONDS, THEMES } from "./studio.mjs";

// The outlines and colours come straight from the official SVGs in brand/logo; only depth and felt are added.
// The pixels of the mark keep their grid and their square corners. Where two of them meet only at a corner
// they stay separate, almost touching.
const MARK = { scale: 20, halfDepth: 10, rim: 2.8, fillet: 0.3, corner: 1.1, cell: 0.5, turn: -0.42, twoTone: true, pieces: ["body", "base"] };
const TERMINAL = { scale: 0.16, halfDepth: 8, rim: 4, fillet: 0.5, corner: 0.9, turn: -0.16, pieces: [..."bitcode", "cursor"] };
// The mark is drawn on a grid of twelve pixels: here each one is a cube of its own, and all of them move apart
// from the centre by the same factor.
const CUBES = { ...MARK, twoTone: false, cubes: 12, spread: 1.6, turn: -0.32 };
export const LOGOS = {
  mark: { ...MARK, svg: markSvg },
  "mark-ink": { ...MARK, svg: markInkSvg },
  "mark-cubes": { ...CUBES, svg: markSvg },
  "mark-ink-cubes": { ...CUBES, svg: markInkSvg },
  terminal: { ...TERMINAL, svg: terminalSvg },
  "terminal-on-dark": { ...TERMINAL, svg: terminalOnDarkSvg },
  wordmark: { ...MARK, scale: 0.2, halfDepth: 7, turn: 0, svg: wordmarkSvg, pieces: ["body", "base", ..."bitcode"] },
};

const FELT_LENGTH = 0.8;
const FELT_INSET = 0.5;
// The blockers have rounded corners: made this much wider, they still cut a straight line up to the outline.
const BLOCKER_OVERLAP = 1.4;
const DARK_NAP = 0.09;
const SEAM_POWER = 24;
const TAU = Math.PI * 2;

function readPieces({ svg, scale, pieces }) {
  const { paths, size } = readOutlines(svg, scale);
  if (paths.length !== pieces.length) throw new Error("Expected " + pieces.length + " shapes in the logo, found " + paths.length);
  return { pieces: paths.map((path, i) => ({ ...path, name: pieces[i] })), size };
}

// One square outline per pixel of the grid, in reading order.
function pixelsOf(pieces, { scale, cubes }) {
  const pixels = pieces.flatMap(({ color, loops }) =>
    loops.map(boundsOf).flatMap(({ min, max }) => {
      const [columns, rows] = [max.x - min.x, max.y - min.y].map((length) => Math.round(length / scale));
      return Array.from({ length: columns * rows }, (_, i) => ({
        color,
        home: new THREE.Vector3(min.x + ((i % columns) + 0.5) * scale, min.y + (Math.floor(i / columns) + 0.5) * scale, 0),
      }));
    }),
  );
  if (pixels.length !== cubes) throw new Error("Expected " + cubes + " pixels in the mark, found " + pixels.length);
  pixels.sort((a, b) => Math.round((b.home.y - a.home.y) / scale) || a.home.x - b.home.x);
  return pixels.map((pixel, i) => ({ ...pixel, name: "cube-" + String(i + 1).padStart(2, "0") }));
}

// The two colours of the mark meet along a clean line: neither felt grows over the other's pixels.
function pixelBlockers(loops, parent) {
  return loops.map((loop) => {
    const box = boundsOf(loop);
    const half = box.getSize(new THREE.Vector2()).multiplyScalar(0.5);
    const object = new THREE.Object3D();
    object.position.set(...box.getCenter(new THREE.Vector2()), 0);
    parent.add(object);
    return { object, shape: { rx: half.x + BLOCKER_OVERLAP, ry: half.y, rz: 1e3, power: SEAM_POWER }, grow: 0 };
  });
}

// The mark is one cushion dyed in two colours, whatever letters follow it; the letters are a cushion each; the
// cubes share a single one.
function solidsOf(spec, pieces) {
  if (spec.cubes) {
    const half = spec.scale / 2;
    const field = outlineField([[[-half, -half], [half, -half], [half, half], [-half, half]]], spec);
    return (options) => new Array(pieces.length).fill(cushion(field, { ...spec, ...options }));
  }
  if (!spec.twoTone) {
    const fields = pieces.map(({ loops }) => outlineField(loops, spec));
    return (options) => fields.map((field) => cushion(field, { ...spec, ...options }));
  }
  const [body, base, ...letters] = pieces;
  const letterFields = letters.map((letter) => outlineField(letter.loops, spec));
  const loops = [...body.loops, ...base.loops];
  const field = outlineField(loops, spec);
  // A touch above the base, whose top face lies exactly on the line.
  const seam = Math.max(...base.loops.flat().map(([, y]) => y)) + 0.05;
  return (options) => [
    ...splitAt(cushion(field, { ...spec, ...options, seam }), seam),
    ...letterFields.map((letterField) => cushion(letterField, { ...spec, ...options })),
  ];
}

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// Apart, together, apart again: the loop starts and ends on the exploded view.
const explosionAt = (seconds) => 1 - smoothstep(1.3, 3.2, seconds) + smoothstep(4.8, 6.7, seconds);

function explosionClip(parts, spread) {
  const times = Array.from({ length: LOOP_SECONDS * 10 + 1 }, (_, i) => i / 10);
  const tracks = parts.map(({ body, home }) => {
    const places = times.flatMap((t) => home.clone().multiplyScalar(1 + (spread - 1) * explosionAt(t)).toArray());
    return new THREE.VectorKeyframeTrack(body.name + ".position", times, places);
  });
  return new THREE.AnimationClip("explosion", LOOP_SECONDS, tracks);
}

// Written out in full, every coordinate would take some twenty characters.
function shortenNumbers(json) {
  for (const { data } of json.geometries)
    for (const attribute of Object.values(data.attributes)) attribute.array = attribute.array.map((value) => Math.round(value * 1e4) / 1e4);
  return json;
}

export function buildLogo(name) {
  const spec = LOGOS[name];
  if (!spec) throw new Error("Unknown logo: " + name);
  const drawing = readPieces(spec);
  const pieces = spec.cubes ? pixelsOf(drawing.pieces, spec) : drawing.pieces;
  const size = drawing.size.clone();
  if (spec.cubes) size.subScalar(spec.scale).multiplyScalar(spec.spread).addScalar(spec.scale);

  const logo = new THREE.Group();
  logo.name = "bitcode-" + name;
  const guides = new THREE.Group();

  const solids = solidsOf(spec, pieces);
  const strandedSolids = solids({ inset: FELT_INSET });
  const parts = pieces.map(({ name: pieceName, color, home = new THREE.Vector3() }, i) => {
    const undercoat = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.82), roughness: 1 });
    const body = new THREE.Mesh(strandedSolids[i], undercoat);
    body.name = spec.cubes ? pieceName : pieceName + "-" + i;
    logo.add(body);
    const felt = createStrands(body.geometry, color, {
      length: FELT_LENGTH, density: 26, rootShade: 0.66, nap: isDark(color) ? DARK_NAP : 0, flushSeams: true, seed: i,
    });
    if (spec.twoTone && i < 2) felt.setBlockers(pixelBlockers(pieces.slice(0, 2).filter((_, other) => other !== i).flatMap((other) => other.loops), guides));
    body.add(felt.mesh);
    return { color, body, felt, home };
  });
  return { spec, size, logo, guides, solids, parts };
}

export function createBitcodeLogo(canvas, { name = "mark", theme = "light", pixelRatio = 1, preserveDrawingBuffer = false } = {}) {
  const { renderer, scene } = createStudio(canvas, { pixelRatio, preserveDrawingBuffer });
  const { spec, size, logo, guides, solids, parts } = buildLogo(name);
  scene.add(logo, guides);
  const explode = (amount) => {
    if (spec.cubes) for (const { body, home } of parts) body.position.copy(home).multiplyScalar(1 + (spec.spread - 1) * amount);
  };
  if (spec.cubes) logo.animations = [explosionClip(parts, spec.spread)];

  const floorY = -size.y / 2 - 13;
  const shadow = contactShadow(size.x * 1.25, Math.max(40, size.x * 0.14), floorY);
  scene.add(shadow);

  const camera = new THREE.PerspectiveCamera(12, 1, 10, 20000);
  let currentTheme = THEMES[theme];
  let pointerTurn = null;

  function setTheme(themeName) {
    currentTheme = THEMES[themeName] || THEMES.light;
    scene.background = currentTheme.background ? new THREE.Color(currentTheme.background) : null;
  }

  function resize(width, height) {
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    const halfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const distance = Math.max((size.x * 1.16 + 24) / camera.aspect, size.y * 1.2 + 44) / 2 / halfFov;
    camera.position.set(0, distance * 0.115, distance);
    camera.lookAt(0, -5, 0);
    camera.updateProjectionMatrix();
  }

  function pose(seconds) {
    const turn = TAU * (seconds / LOOP_SECONDS);
    const lift = Math.sin(turn * 2);
    const explosion = explosionAt(((seconds % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS);
    explode(explosion);
    logo.position.y = 2.5 * lift;
    logo.rotation.set(pointerTurn ? -pointerTurn.y * 0.2 : 0, pointerTurn ? pointerTurn.x * 0.6 : spec.turn * Math.cos(turn), 0);
    guides.position.copy(logo.position);
    guides.rotation.copy(logo.rotation);
    shadow.scale.setScalar((1.02 - 0.04 * lift) * (spec.cubes ? 0.72 + 0.28 * explosion : 1));
    shadow.material.opacity = currentTheme.shadow * (1 - 0.15 * lift);
  }

  async function withModelMaterials(exportScene) {
    const maps = createFeltMaps();
    const strandBodies = parts.map(({ body }) => ({ geometry: body.geometry, material: body.material }));
    logo.position.set(0, 0, 0);
    logo.rotation.set(0, 0, 0);
    explode(1);
    const modelSolids = solids({ cell: 0.8 });
    parts.forEach(({ body, felt, color }, i) => {
      body.remove(felt.mesh);
      body.geometry = modelSolids[i];
      body.material = feltMaterial(body.name, color, maps);
    });
    logo.updateMatrixWorld(true);
    try {
      return await exportScene();
    } finally {
      parts.forEach(({ body, felt }, i) => {
        body.add(felt.mesh);
        Object.assign(body, strandBodies[i]);
      });
    }
  }

  setTheme(theme);

  return {
    renderer,
    scene,
    camera,
    logo,
    resize,
    setTheme,
    setPointerGaze(normalized) {
      pointerTurn = normalized;
    },
    render(seconds) {
      pose(seconds);
      renderer.render(scene, camera);
    },
    exportGLB: () => withModelMaterials(() => new GLTFExporter().parseAsync(logo, { binary: true, onlyVisible: true, animations: logo.animations })),
    exportThreeJSON: () => withModelMaterials(() => shortenNumbers(logo.toJSON())),
  };
}
