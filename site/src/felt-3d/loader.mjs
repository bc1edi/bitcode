import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { createFelt } from "./felt.mjs";
import { clamp, mix, mulberry32, smoothstep } from "./maths.mjs";

// The pixel b of brand/logo/mark.svg, one felt cube per pixel. The cubes float down and stack up while the
// world loads, then the camera goes through the hole of the b and comes out in the landscape.
const ORANGE = "#f7931a";
const INK = "#0b0e11";
// Column, row (0 is the bottom one) and colour, in the order they land.
const PIXELS = [
  [0, 0, INK], [1, 0, INK], [0, 1, ORANGE], [3, 1, ORANGE], [0, 2, ORANGE], [1, 2, ORANGE],
  [3, 2, ORANGE], [0, 3, ORANGE], [2, 3, ORANGE], [0, 4, ORANGE], [2, 4, ORANGE], [1, 4, ORANGE],
];
const HOLE = { column: 1, row: 3 };
const COLUMNS = 4;
const ROWS = 5;
const CUBE = 47;
const FELT_INSET = 1.2;
const PACE = {
  first: { stagger: 0.105, fall: 0.95, rest: 0.1, through: 0.95 },
  again: { stagger: 0.026, fall: 0.36, rest: 0.02, through: 0.45 },
};
// Share of the last flight after which the b lies behind the camera.
const PASSED = 0.74;
const LANDING = 0.7;
const REBOUND = 0.2;
const HURRY = 3;
const LONGEST_WAIT = 8;

export function createLoader({ first, fibres }) {
  const pace = first ? PACE.first : PACE.again;
  const group = new THREE.Group();
  const side = CUBE - 2 * FELT_INSET;
  const box = new RoundedBoxGeometry(side, side, side, 3, 3);
  box.deleteAttribute("uv");
  const body = mergeVertices(box, 1e-3);
  const random = mulberry32(12);
  const cubes = PIXELS.map(([column, row, color], index) => {
    const cube = new THREE.Group();
    const felt = createFelt(body, color, { count: fibres, random: mulberry32(index + 1), keepsClear: () => false });
    cube.add(new THREE.Mesh(body, new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.82), roughness: 1, fog: false })), felt.mesh);
    group.add(cube);
    return {
      cube, felt,
      x: (column - HOLE.column) * CUBE,
      y: (row - HOLE.row) * CUBE,
      start: index * pace.stagger,
      spin: [random() - 0.5, random() - 0.5, random() - 0.5].map((value) => value * 3.4),
      sway: (random() - 0.5) * CUBE * 1.6,
    };
  });
  const middle = { x: ((COLUMNS - 1) / 2 - HOLE.column) * CUBE, y: ((ROWS - 1) / 2 - HOLE.row) * CUBE };
  const lastStart = cubes.at(-1).start;
  const landed = lastStart + pace.fall;
  const leaves = landed + pace.rest;
  const end = leaves + pace.through;
  let clock = 0;
  let waited = 0;
  let rate = 1;
  let ready = false;

  return {
    group,
    get done() { return clock >= end; },
    ready() { ready = true; },
    hurry() { rate = HURRY; },
    // Returns how far the camera is on its way through the b, and how much of the b stands.
    update(delta, time, { width, height, distance, unitsPerPx, devicePxPerUnit }) {
      waited += delta;
      clock += delta * rate;
      // The last cube stays up until everything behind it has loaded.
      if (!ready && waited < LONGEST_WAIT) clock = Math.min(clock, lastStart);
      const through = clamp((clock - leaves) / pace.through, 0, 1);
      const scale = (Math.min(width * 0.62, height * 0.5) * unitsPerPx) / (ROWS * CUBE);
      const near = Math.min(1.1, through / PASSED) ** 2.2;
      const offCentre = 1 - smoothstep(0, 0.55, through);
      group.scale.setScalar(scale);
      group.position.set(-middle.x * scale * offCentre, -middle.y * scale * offCentre, -mix(distance, -CUBE * scale * 2, near));
      group.rotation.set(0.05 * Math.sin(time * 1.1) * offCentre, (-0.3 + 0.1 * Math.sin(time * 0.9)) * offCentre, 0);
      const ceiling = (height * unitsPerPx) / 2 / scale + CUBE * 3;
      let standing = 0;
      for (const { cube, felt, x, y, start, spin, sway } of cubes) {
        const progress = clamp((clock - start) / pace.fall, 0, 1);
        cube.visible = progress > 0;
        if (!cube.visible) continue;
        const fall = clamp(progress / LANDING, 0, 1);
        const after = clamp((progress - LANDING) / (1 - LANDING), 0, 1);
        const above = (1 - fall ** 1.7) * (ceiling - y) + REBOUND * CUBE * 4 * after * (1 - after);
        const loose = 1 - smoothstep(0.25, 1, fall);
        const press = 0.13 * Math.sin(Math.PI * clamp(after * 2.6, 0, 1));
        cube.position.set(x + sway * loose, y + above - (CUBE * press) / 2, 0);
        cube.rotation.set(spin[0] * loose, spin[1] * loose, spin[2] * loose);
        cube.scale.set(1 + press * 0.4, 1 - press, 1 + press * 0.4);
        felt.setScale((devicePxPerUnit * scale * distance) / Math.max(60, -group.position.z));
        standing += fall === 1 ? 1 / cubes.length : 0;
      }
      return { through, standing, floor: height / 2 + ((ROWS * CUBE) / 2 * scale) / unitsPerPx };
    },
    dispose() {
      group.removeFromParent();
      body.dispose();
      for (const { felt } of cubes) felt.dispose();
    },
  };
}
