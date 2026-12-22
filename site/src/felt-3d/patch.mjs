import * as THREE from "three";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import hash from "./symbols/hash.svg";
import merkle from "./symbols/merkle.svg";
import node from "./symbols/node.svg";
import script from "./symbols/script.svg";

// The symbol sewn on the back of each Sat, as in the brand's 3D felt masters.
const SYMBOLS = { node, script, hash, merkle };
const SIZE = 27;
const RELIEF = 2.8;
const BEVEL = 1;
const STITCH = { inset: 1.5, length: 1.25, gap: 0.85, radius: 0.24 };
const THREAD = { onColour: "#f6ede1", onLight: "#f7931a" };

// Points at a steady pace along a closed outline, moved inwards.
function seam(outline) {
  const curve = new THREE.CurvePath();
  outline.forEach((point, i) => curve.add(new THREE.LineCurve(point, outline[(i + 1) % outline.length])));
  const clockwise = THREE.ShapeUtils.isClockWise(outline);
  const total = curve.getLength();
  const at = (distance) => {
    const u = (((distance / total) % 1) + 1) % 1;
    const point = curve.getPointAt(u);
    const ahead = curve.getPointAt((u + 0.004) % 1);
    const along = ahead.sub(point).normalize();
    const side = clockwise ? 1 : -1;
    return new THREE.Vector3(point.x + along.y * STITCH.inset * side, point.y - along.x * STITCH.inset * side, 0);
  };
  const count = Math.round(total / (STITCH.length + STITCH.gap));
  return Array.from({ length: count }, (_, i) => {
    const start = (total * i) / count;
    const points = [0, 0.5, 1].map((t) => {
      const point = at(start + t * STITCH.length);
      point.z = RELIEF + BEVEL - (t === 0.5 ? 0 : 0.3);
      return point;
    });
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 4, STITCH.radius, 5);
  });
}

export function createPatch(id, bumpMap) {
  const { paths } = new SVGLoader().parse(SYMBOLS[id]);
  const box = new THREE.Box2();
  const drawings = paths.map((path) => ({ color: path.userData.style.fill, shapes: SVGLoader.createShapes(path) }));
  for (const { shapes } of drawings) for (const shape of shapes) box.expandByPoint(new THREE.Box2().setFromPoints(shape.getPoints()).min).expandByPoint(new THREE.Box2().setFromPoints(shape.getPoints()).max);
  const centre = box.getCenter(new THREE.Vector2());
  const extent = box.getSize(new THREE.Vector2());
  const scale = SIZE / Math.max(extent.x, extent.y);
  const fit = (points) => points.map(({ x, y }) => new THREE.Vector2((x - centre.x) * scale, (centre.y - y) * scale));

  const group = new THREE.Group();
  const outlines = [];
  drawings.forEach(({ color, shapes }, layer) => {
    for (const drawn of shapes) {
      const outline = fit(drawn.getPoints(10));
      const shape = new THREE.Shape(outline);
      shape.holes = drawn.holes.map((hole) => new THREE.Path(fit(hole.getPoints(10))));
      const depth = layer ? RELIEF - 1.2 : RELIEF;
      const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: BEVEL, bevelSize: 0.6, bevelOffset: -0.6, bevelSegments: 3, curveSegments: 8 });
      group.add(new THREE.Mesh(geometry, new THREE.MeshPhysicalMaterial({ color, roughness: 1, bumpMap, bumpScale: 1.4, sheen: 0.5, sheenRoughness: 0.6, sheenColor: new THREE.Color("#ffffff"), fog: false })));
      if (layer) continue;
      outlines.push(outline);
      const thread = new THREE.Color(color).getHSL({}).l > 0.7 ? THREAD.onLight : THREAD.onColour;
      group.add(new THREE.Mesh(mergeGeometries(seam(outline)), new THREE.MeshStandardMaterial({ color: thread, roughness: 0.62, fog: false })));
    }
  });
  return { group, covers: (x, y) => outlines.some((outline) => insidePolygon(outline, x, y)) };
}

function insidePolygon(points, x, y) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
