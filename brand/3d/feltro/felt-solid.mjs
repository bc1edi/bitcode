import * as THREE from "three";

// Turns a flat outline into a cushion: an extrusion of the outline with rounded rims. It works on distance
// fields, so letters with tight inner corners and holes come out as clean as plain rectangles.
const GRID = 0.35;
const MARGIN = 6;

function sampleGrid(box, valueAt) {
  const columns = Math.ceil((box.max.x - box.min.x) / GRID) + 1;
  const rows = Math.ceil((box.max.y - box.min.y) / GRID) + 1;
  const values = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++)
      values[row * columns + column] = valueAt(box.min.x + column * GRID, box.min.y + row * GRID, row * columns + column);
  return { box, columns, rows, values };
}

function distanceToSegments(x, y, segments) {
  let nearest = Infinity;
  for (let i = 0; i < segments.length; i += 4) {
    const ax = segments[i];
    const ay = segments[i + 1];
    const dx = segments[i + 2] - ax;
    const dy = segments[i + 3] - ay;
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    const ex = x - ax - dx * t;
    const ey = y - ay - dy * t;
    nearest = Math.min(nearest, ex * ex + ey * ey);
  }
  return Math.sqrt(nearest);
}

function windingNumber(x, y, segments) {
  let winding = 0;
  for (let i = 0; i < segments.length; i += 4) {
    const [ax, ay, bx, by] = [segments[i], segments[i + 1], segments[i + 2], segments[i + 3]];
    if (ay <= y === by <= y) continue;
    if (ax + ((y - ay) / (by - ay)) * (bx - ax) > x) winding += by > ay ? 1 : -1;
  }
  return winding;
}

// Marching squares: the line where the field crosses the level, as loose segments.
function contour({ box, columns, rows, values }, level) {
  const segments = [];
  for (let row = 0; row < rows - 1; row++)
    for (let column = 0; column < columns - 1; column++) {
      const at = [[0, 0], [1, 0], [1, 1], [0, 1]];
      const heights = at.map(([dx, dy]) => values[(row + dy) * columns + column + dx] - level);
      const crossings = [];
      for (let side = 0; side < 4; side++) {
        const next = (side + 1) % 4;
        if (heights[side] < 0 === heights[next] < 0) continue;
        const t = heights[side] / (heights[side] - heights[next]);
        crossings.push(
          box.min.x + (column + at[side][0] + (at[next][0] - at[side][0]) * t) * GRID,
          box.min.y + (row + at[side][1] + (at[next][1] - at[side][1]) * t) * GRID,
        );
      }
      for (let i = 0; i + 3 < crossings.length; i += 4) segments.push(...crossings.slice(i, i + 4));
    }
  return Float64Array.from(segments);
}

function distanceFromContour(grid, level) {
  const segments = contour(grid, level);
  return sampleGrid(grid.box, (x, y, i) => Math.sign(grid.values[i] - level) * distanceToSegments(x, y, segments) + level);
}

// loops: closed outlines as lists of [x, y]; they may touch or overlap. fillet rounds the inner
// corners, corner the outer ones; parts that touch only at a corner come out separate, a hair apart.
export function outlineField(loops, { fillet, corner }) {
  const segments = Float64Array.from(loops.flatMap((loop) => loop.flatMap((point, i) => [...point, ...loop[(i + 1) % loop.length]])));
  const box = new THREE.Box2().setFromPoints(loops.flat().map(([x, y]) => new THREE.Vector2(x, y))).expandByScalar(MARGIN);
  const raw = sampleGrid(box, (x, y) => distanceToSegments(x, y, segments) * (windingNumber(x, y, segments) ? -1 : 1));
  return distanceFromContour(distanceFromContour(raw, fillet), -corner);
}

export function lookup({ box, columns, rows, values }, x, y) {
  const u = Math.min(columns - 1.001, Math.max(0, (x - box.min.x) / GRID));
  const v = Math.min(rows - 1.001, Math.max(0, (y - box.min.y) / GRID));
  const column = Math.floor(u);
  const row = Math.floor(v);
  const i = row * columns + column;
  const [s, t] = [u - column, v - row];
  return (values[i] * (1 - s) + values[i + 1] * s) * (1 - t) + (values[i + columns] * (1 - s) + values[i + columns + 1] * s) * t;
}

function slopeAt(field, x, y) {
  const reach = GRID * 1.5;
  const dx = lookup(field, x + reach, y) - lookup(field, x - reach, y);
  const dy = lookup(field, x, y + reach) - lookup(field, x, y - reach);
  const length = Math.hypot(dx, dy) || 1;
  return [dx / length, dy / length];
}

// The line at a level of the field as closed loops of points, to run a seam along.
export function contourLoops(field, level) {
  const segments = contour(field, level);
  const keyOf = (x, y) => Math.round(x * 1e4) + ":" + Math.round(y * 1e4);
  const touching = new Map();
  for (let i = 0; i < segments.length; i += 4)
    for (const end of [0, 2]) {
      const key = keyOf(segments[i + end], segments[i + end + 1]);
      touching.set(key, [...(touching.get(key) ?? []), { segment: i, other: 2 - end }]);
    }
  const used = new Set();
  const loops = [];
  for (let start = 0; start < segments.length; start += 4) {
    if (used.has(start)) continue;
    const loop = [];
    let step = { segment: start, other: 2 };
    while (step) {
      used.add(step.segment);
      const point = [segments[step.segment + step.other], segments[step.segment + step.other + 1]];
      loop.push(point);
      step = touching.get(keyOf(...point)).find(({ segment }) => !used.has(segment));
    }
    loops.push(loop);
  }
  return loops;
}

// Surface nets over the solid, then every vertex is pulled onto the exact surface.
// inset leaves room for the strands; tile sets the size of the felt map for the UVs, which unroll the front
// over the rim and down the side. Front and back meet halfway along the side, where they mirror.
// A row of vertices runs exactly along y = seam, so that splitAt can part two colours along a straight line.
export function cushion(field, { halfDepth, rim, inset = 0, cell = 0.7, tile = 30, seam = 0 }) {
  const depth = halfDepth - inset;
  const radius = rim - inset;
  const surface = (x, y, z) => {
    const across = lookup(field, x, y) + inset + radius;
    const along = Math.abs(z) - depth + radius;
    return Math.min(Math.max(across, along), 0) + Math.hypot(Math.max(across, 0), Math.max(along, 0)) - radius;
  };
  const normalAt = (x, y, z) => {
    const across = Math.max(0, lookup(field, x, y) + inset + radius);
    const along = Math.max(0, Math.abs(z) - depth + radius);
    const length = Math.hypot(across, along);
    if (!length) return [0, 0, Math.sign(z) || 1];
    const [sx, sy] = slopeAt(field, x, y);
    return [(sx * across) / length, (sy * across) / length, (Math.sign(z) * along) / length];
  };

  const { min, max } = field.box;
  const seamRow = Math.ceil((seam - min.y) / cell) + 0.5;
  const origin = [min.x, seam - seamRow * cell, -halfDepth - cell * 1.37];
  const size = [max.x - min.x, max.y - origin[1], -2 * origin[2]].map((length) => Math.ceil(length / cell) + 1);
  const strides = [1, size[0], size[0] * size[1]];
  const values = new Float32Array(size[0] * size[1] * size[2]);
  const point = (i, j, k) => [origin[0] + i * cell, origin[1] + j * cell, origin[2] + k * cell];
  const forEachNode = (visit) => {
    for (let k = 0; k < size[2]; k++)
      for (let j = 0; j < size[1]; j++)
        for (let i = 0; i < size[0]; i++) visit([i, j, k], i + j * strides[1] + k * strides[2]);
  };
  forEachNode((node, id) => (values[id] = surface(...point(...node))));

  const vertexOf = new Int32Array(values.length).fill(-1);
  const positions = [];
  const normals = [];
  const uvs = [];
  forEachNode((node, id) => {
    if (node.some((n, axis) => n === size[axis] - 1)) return;
    const sum = [0, 0, 0];
    let crossings = 0;
    for (let corner = 0; corner < 8; corner++)
      for (let axis = 0; axis < 3; axis++) {
        if (corner & (1 << axis)) continue;
        const offset = [corner & 1, (corner >> 1) & 1, (corner >> 2) & 1];
        const from = id + offset[0] + offset[1] * strides[1] + offset[2] * strides[2];
        const [a, b] = [values[from], values[from + strides[axis]]];
        if (a < 0 === b < 0) continue;
        offset[axis] += a / (a - b);
        for (let n = 0; n < 3; n++) sum[n] += offset[n];
        crossings++;
      }
    if (!crossings) return;
    let at = node.map((n, axis) => origin[axis] + (n + sum[axis] / crossings) * cell);
    for (let step = 0; step < 3; step++) {
      const gap = surface(...at);
      const normal = normalAt(...at);
      at = at.map((value, axis) => value - gap * normal[axis]);
    }
    const normal = normalAt(...at);
    const tilt = Math.acos(Math.min(1, Math.abs(normal[2])));
    const unrolled = radius * (tilt - Math.sin(tilt)) + Math.max(0, depth - radius - Math.abs(at[2]));
    const outward = Math.hypot(normal[0], normal[1]) || 1;
    vertexOf[id] = positions.length / 3;
    positions.push(...at);
    normals.push(...normal);
    uvs.push((at[0] + (normal[0] / outward) * unrolled) / tile, (at[1] + (normal[1] / outward) * unrolled) / tile);
  });

  const indices = [];
  forEachNode((node, id) => {
    for (let axis = 0; axis < 3; axis++) {
      const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
      if (node[axis] === size[axis] - 1 || !node[u] || !node[v]) continue;
      const inside = values[id] < 0;
      if (inside === values[id + strides[axis]] < 0) continue;
      const ring = [id - strides[u] - strides[v], id - strides[v], id, id - strides[u]].map((i) => vertexOf[i]);
      if (!inside) ring.reverse();
      indices.push(ring[0], ring[1], ring[2], ring[0], ring[2], ring[3]);
    }
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

// One solid in two colours: every face that crosses y = seam is cut along it, so the line is straight even where
// the surface curves.
export function splitAt(geometry, seam) {
  const ON_LINE = 1e-3;
  const attributes = Object.entries(geometry.attributes);
  const widths = attributes.map(([, { itemSize }]) => itemSize);
  const vertices = Array.from({ length: geometry.attributes.position.count }, (_, i) =>
    attributes.flatMap(([, { array, itemSize }]) => Array.from(array.subarray(i * itemSize, (i + 1) * itemSize))),
  );
  const heightAt = (id) => {
    const height = vertices[id][1] - seam;
    return Math.abs(height) < ON_LINE ? 0 : height;
  };
  const cuts = new Map();
  const cutBetween = (a, b) => {
    const key = Math.min(a, b) + ":" + Math.max(a, b);
    if (!cuts.has(key)) {
      const t = heightAt(a) / (heightAt(a) - heightAt(b));
      cuts.set(key, vertices.push(vertices[a].map((value, n) => value + (vertices[b][n] - value) * t)) - 1);
    }
    return cuts.get(key);
  };

  return [1, -1].map((side) => {
    const faces = [];
    const { array } = geometry.index;
    for (let i = 0; i < array.length; i += 3) {
      const corners = array.slice(i, i + 3);
      const kept = [];
      let reaches = false;
      corners.forEach((corner, n) => {
        const next = corners[(n + 1) % 3];
        const [here, there] = [heightAt(corner) * side, heightAt(next) * side];
        if (here >= 0) kept.push(corner);
        if (here > 0) reaches = true;
        if (here * there < 0) kept.push(cutBetween(corner, next));
      });
      // A face lying in the seam itself is the top of the lower part.
      if (!reaches && !(side < 0 && kept.length === 3)) continue;
      for (let n = 1; n + 1 < kept.length; n++) faces.push(kept[0], kept[n], kept[n + 1]);
    }
    const order = new Map();
    const index = faces.map((id) => order.get(id) ?? order.set(id, order.size).get(id));
    const part = new THREE.BufferGeometry();
    let offset = 0;
    attributes.forEach(([name], n) => {
      const from = offset;
      offset += widths[n];
      part.setAttribute(name, new THREE.Float32BufferAttribute([...order.keys()].flatMap((id) => vertices[id].slice(from, from + widths[n])), widths[n]));
    });
    return part.setIndex(index);
  });
}
