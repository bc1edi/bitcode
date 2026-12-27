import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import hashSvg from "./symbols/hash.svg";
import merkleSvg from "./symbols/merkle.svg";
import nodeSvg from "./symbols/node.svg";
import scriptSvg from "./symbols/script.svg";
import { contourLoops, cushion, lookup, outlineField } from "./felt-solid.mjs";
import { createStrands } from "./strands.mjs";
import { feltMaterial, isDark } from "./studio.mjs";
import { readOutlines } from "./svg-outlines.mjs";

// The symbol each mascot wears, cut out of felt and sewn on the back of the Sat. The drawings in symbols/
// follow the outlines of the mascots in assets/sats.
const SYMBOLS = { node: nodeSvg, script: scriptSvg, hash: hashSvg, merkle: merkleSvg };
const SIZE = 27;
const CLOTH = { halfDepth: 2.8, rim: 1.3, fillet: 0.3, corner: 0.9, cell: 0.4 };
// The piece seen through the hole of the symbol lies lower than the cloth around it.
const LINING = { ...CLOTH, halfDepth: 1.9, fillet: 0.3, corner: 0.1 };
const LINING_OVERLAP = 0.5;
const FELT_LENGTH = 0.6;
const FELT_INSET = 0.35;
const STITCH = { inset: 1.15, length: 1.25, gap: 0.85, radius: 0.21, dip: 0.34, groove: 0.3 };
const THREAD = { onColour: "#f6ede1", onLight: "#f7931a" };

const signedArea = (loop) => loop.reduce((sum, [x, y], i) => sum + x * loop[(i + 1) % loop.length][1] - loop[(i + 1) % loop.length][0] * y, 0);

function pointsAlong(loop) {
  const closed = [...loop, loop[0]];
  const reached = [0];
  for (let i = 1; i < closed.length; i++) reached.push(reached[i - 1] + Math.hypot(closed[i][0] - closed[i - 1][0], closed[i][1] - closed[i - 1][1]));
  const total = reached.at(-1);
  const at = (distance) => {
    const target = ((distance % total) + total) % total;
    const i = Math.max(1, reached.findIndex((length) => length >= target));
    const t = (target - reached[i - 1]) / (reached[i] - reached[i - 1] || 1);
    return closed[i].map((value, axis) => closed[i - 1][axis] + (value - closed[i - 1][axis]) * t);
  };
  return { total, at };
}

// Short lengths of thread that come up through the cloth and go back in.
function stitches(loops, surfaceZ) {
  const threads = loops.flatMap((loop) => {
    const { total, at } = pointsAlong(loop);
    const count = Math.round(total / (STITCH.length + STITCH.gap));
    return Array.from({ length: count }, (_, i) => {
      const start = (total * i) / count;
      const curve = new THREE.CatmullRomCurve3(
        [0, 0.2, 0.5, 0.8, 1].map((t) => new THREE.Vector3(...at(start + t * STITCH.length), surfaceZ - STITCH.dip * (2 * t - 1) ** 4)),
      );
      return new THREE.TubeGeometry(curve, 10, STITCH.radius, 8);
    });
  });
  return mergeGeometries(threads);
}

export function createPatch(id) {
  const drawing = readOutlines(SYMBOLS[id], 1);
  const { paths } = readOutlines(SYMBOLS[id], SIZE / Math.max(drawing.size.x, drawing.size.y));
  const [cloth, lining] = paths;
  const outward = Math.sign(signedArea(cloth.loops[0]));
  const silhouette = outlineField(cloth.loops.filter((loop) => Math.sign(signedArea(loop)) === outward), CLOTH);

  const group = new THREE.Group();
  group.name = id + "-patch";
  const alongSeam = (x, y, z) => z > 0 && Math.abs(lookup(silhouette, x, y) + STITCH.inset - FELT_INSET) < STITCH.groove;
  const pieces = [
    { ...cloth, field: outlineField(cloth.loops, CLOTH), form: CLOTH, keepsClear: alongSeam },
    ...(lining ? [{ ...lining, field: outlineField(lining.loops, { ...LINING }), form: LINING, grow: LINING_OVERLAP }] : []),
  ].map(({ id: name, color, field, form, keepsClear, grow = 0 }, seed) => {
    const undercoat = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.82), roughness: 1 });
    const body = new THREE.Mesh(cushion(field, { ...form, inset: FELT_INSET - grow }), undercoat);
    body.name = id + "-" + name;
    group.add(body);
    const felt = createStrands(body.geometry, color, {
      length: FELT_LENGTH, density: 60, width: 0.05, rootShade: 0.7, nap: isDark(color) ? 0.09 : 0, seed, keepsClear,
    });
    body.add(felt.mesh);
    return { name: body.name, color, body, felt, field, form, grow };
  });

  const thread = new THREE.Mesh(
    stitches(contourLoops(silhouette, -STITCH.inset), CLOTH.halfDepth + 0.06),
    new THREE.MeshStandardMaterial({ color: new THREE.Color(cloth.color).getHSL({}).l > 0.7 ? THREAD.onLight : THREAD.onColour, roughness: 0.62 }),
  );
  thread.name = id + "-stitches";
  group.add(thread);

  return {
    group,
    // Seen from the front of the patch: is this point under it?
    covers: (x, y) => lookup(silhouette, x, y) < 0,
    // Swaps the strands for the felt texture that model files can carry; returns the way back.
    useModelMaterials(maps) {
      const stranded = pieces.map(({ body }) => ({ geometry: body.geometry, material: body.material }));
      for (const { name, color, body, felt, field, form, grow } of pieces) {
        body.remove(felt.mesh);
        body.geometry = cushion(field, { ...form, inset: -grow });
        body.material = feltMaterial(name, color, maps);
      }
      return () =>
        pieces.forEach(({ body, felt }, i) => {
          body.add(felt.mesh);
          Object.assign(body, stranded[i]);
        });
    },
  };
}
