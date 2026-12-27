import * as THREE from "three";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";

export const boundsOf = (loop) => new THREE.Box2().setFromPoints(loop.map((point) => new THREE.Vector2(...point)));

// Every path of a drawing as { id, color, loops }, scaled, centred on the origin and with y pointing up.
export function readOutlines(svg, scale) {
  const paths = new SVGLoader().parse(svg).paths.map((path) => ({
    id: path.userData.node.id,
    color: path.userData.style.fill,
    loops: path.subPaths.map((loop) => {
      const points = loop.getPoints(16).map(({ x, y }) => [x * scale, -y * scale]);
      return points.filter((point, i) => Math.hypot(...point.map((value, axis) => value - points.at(i - 1)[axis])) > 1e-6);
    }),
  }));
  const box = boundsOf(paths.flatMap(({ loops }) => loops.flat()));
  const centre = box.getCenter(new THREE.Vector2());
  for (const path of paths) path.loops = path.loops.map((loop) => loop.map(([x, y]) => [x - centre.x, y - centre.y]));
  return { paths, size: box.getSize(new THREE.Vector2()) };
}
