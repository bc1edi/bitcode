import * as THREE from "three";

// Tennis-ball felt for the sharp Sats: short fibres planted on the body and drawn as camera-facing ribbons.
// The live version of the strands behind the brand stills: the same cloth with far fewer, wider fibres,
// and the number drawn follows the size on screen.
const SEGMENTS = 2;
const FIBRE_LENGTH = 1.9;
const MIN_HALF_WIDTH = 0.1;
// Half a device pixel wide on each side: anything thinner only flickers.
const HALF_WIDTH_PX = 0.55;
const FIBRES_PER_PX = 0.95;

const VERTEX_HEAD = /* glsl */ `
attribute vec3 root;
attribute vec3 grain;
attribute vec4 seed;
uniform float fibreWidth;
uniform vec3 eyePoint;
uniform vec4 eyeBoxes[2];
varying float vAlong;
varying float vTone;
varying float vSynthetic;

float distanceToEye(vec2 p, vec4 box) {
  float corner = min(box.z, box.w);
  vec2 d = abs(p - box.xy) - box.zw + corner;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - corner;
}
`;

const VERTEX_NORMAL = /* glsl */ `
vec3 stray = seed.xyz - grain * dot(seed.xyz, grain);
float fringe = 1.0;
if (root.z > 0.0) {
  for (int i = 0; i < 2; i++) fringe *= smoothstep(-0.6, 5.0, distanceToEye(root.xy, eyeBoxes[i]));
}
float along = position.y;
// About two thirds crimped, matte wool and one third finer, straighter, glossier nylon.
float synthetic = step(0.66, fract(seed.x * 9.17 + seed.w * 3.3));
float loose = step(0.93, fract(seed.w * 13.7));
float reach = ${FIBRE_LENGTH.toFixed(1)} * mix(0.7, 1.05, seed.w) * (1.0 + 0.4 * loose) * mix(0.25, 1.0, fringe) * step(0.001, fringe);
// The nap of felt: fibres lie in every direction and curl, with no parting and no tufts.
vec3 lean = stray * 1.35;
vec3 curl = cross(grain, stray) * sin(along * mix(7.5, 2.5, synthetic) + seed.w * 6.28) * mix(0.62, 0.18, synthetic) * along;
vec3 fibrePoint = root + reach * (grain * (along - 0.5 * along * along) + lean * along * along + curl);
vec3 tangent = normalize(grain * (1.0 - 0.4 * along) + lean * 2.0 * along + 1e-4);
vec3 across = normalize(cross(tangent, eyePoint - fibrePoint));
fibrePoint += across * position.x * fibreWidth * mix(1.15, 0.8, synthetic) * (1.0 - 0.7 * along * along) * step(0.001, fringe);
vAlong = along;
vTone = fract(seed.w * 7.31 + seed.x * 3.7);
vSynthetic = synthetic;
// Lit mostly as the soft body under the fibres, so that none turns black on its own.
vec3 objectNormal = normalize(grain + stray * 0.5 + across * position.x * 0.35);
`;

const FRAGMENT_HEAD = /* glsl */ `
varying float vAlong;
varying float vTone;
varying float vSynthetic;
`;

const FRAGMENT_COLOR = /* glsl */ `
#include <color_fragment>
diffuseColor.rgb *= mix(0.82, 1.1, smoothstep(0.05, 0.95, vAlong)) * mix(0.9, 1.12, vTone);
// Wool takes the dye unevenly; nylon stays clean and a little lighter.
float heather = fract(vTone * 17.3);
diffuseColor.rgb *= mix(mix(0.93, 1.05, heather), 1.1, vSynthetic);
`;

// Light passes through the fibres: a floor under the shadows and a halo along the outline.
const FRAGMENT_LIGHT = /* glsl */ `
float facing = clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0);
outgoingLight += diffuseColor.rgb * (0.1 + 0.42 * pow(1.0 - facing, 2.4) * vAlong);
#include <opaque_fragment>
`;

function ribbon(geometry) {
  const positions = [];
  const indices = [];
  for (let i = 0; i <= SEGMENTS; i++) positions.push(-1, i / SEGMENTS, 0, 1, i / SEGMENTS, 0);
  for (let i = 0; i < SEGMENTS; i++) indices.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  // The shader ignores these normals, but without them three.js switches to flat shading.
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(positions.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  geometry.setIndex(indices);
}

// Fibres are planted in random order, so drawing only the first ones still covers the body evenly.
// The whole body gets them, back included: a Sat can be turned round by hand.
function plant(geometry, body, count, random, keepsClear) {
  const { position, normal } = body.attributes;
  const index = body.index;
  const vector = () => new THREE.Vector3();
  const corners = [vector(), vector(), vector()];
  const normals = [vector(), vector(), vector()];
  const edge = vector();
  const other = vector();
  const read = (face) => {
    for (let i = 0; i < 3; i++) {
      corners[i].fromBufferAttribute(position, index.getX(face * 3 + i));
      normals[i].fromBufferAttribute(normal, index.getX(face * 3 + i));
    }
  };
  const faces = [];
  const reachedArea = [];
  let area = 0;
  for (let face = 0; face < index.count / 3; face++) {
    read(face);
    area += edge.subVectors(corners[1], corners[0]).cross(other.subVectors(corners[2], corners[0])).length() / 2;
    faces.push(face);
    reachedArea.push(area);
  }
  const roots = new Float32Array(count * 3);
  const grains = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 4);
  const point = vector();
  const grain = vector();
  for (let i = 0; i < count; i++) {
    const wanted = random() * area;
    let low = 0;
    let high = faces.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (reachedArea[middle] < wanted) low = middle + 1;
      else high = middle;
    }
    read(faces[low]);
    let u = random();
    let v = random();
    if (u + v > 1) [u, v] = [1 - u, 1 - v];
    const blend = (list, target) => target.copy(list[0]).multiplyScalar(1 - u - v).addScaledVector(list[1], u).addScaledVector(list[2], v);
    if (keepsClear(blend(corners, point))) {
      i--;
      continue;
    }
    point.toArray(roots, i * 3);
    blend(normals, grain).normalize().toArray(grains, i * 3);
    seeds.set([random() * 2 - 1, random() * 2 - 1, random() * 2 - 1, random()], i * 4);
  }
  geometry.setAttribute("root", new THREE.InstancedBufferAttribute(roots, 3));
  geometry.setAttribute("grain", new THREE.InstancedBufferAttribute(grains, 3));
  geometry.setAttribute("seed", new THREE.InstancedBufferAttribute(seeds, 4));
  return area;
}

export function createFelt(body, color, { count, random, keepsClear }) {
  const geometry = new THREE.InstancedBufferGeometry();
  ribbon(geometry);
  const area = plant(geometry, body, count, random, keepsClear);
  geometry.instanceCount = count;
  // The instances reach past the ribbon that three.js would measure for culling.
  body.computeBoundingSphere();
  geometry.boundingSphere = body.boundingSphere.clone();
  geometry.boundingSphere.radius += FIBRE_LENGTH;

  const uniforms = {
    fibreWidth: { value: MIN_HALF_WIDTH },
    eyePoint: { value: new THREE.Vector3() },
    eyeBoxes: { value: [new THREE.Vector4(1e3, 0, 1, 1), new THREE.Vector4(1e3, 0, 1, 1)] },
  };
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.7, envMapIntensity: 1.1, side: THREE.DoubleSide, transparent: true, fog: false });
  // DoubleSide and transparent would otherwise draw every fibre twice.
  material.forceSinglePass = true;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      VERTEX_HEAD +
      shader.vertexShader
        .replace("#include <beginnormal_vertex>", VERTEX_NORMAL)
        .replace("#include <begin_vertex>", "vec3 transformed = fibrePoint;");
    shader.fragmentShader =
      FRAGMENT_HEAD +
      shader.fragmentShader
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(0.98, 0.42, vSynthetic);")
        .replace("#include <normal_fragment_maps>", "normal = normalize(vNormal);")
        .replace("#include <color_fragment>", FRAGMENT_COLOR)
        .replace("#include <opaque_fragment>", FRAGMENT_LIGHT);
  };
  material.customProgramCacheKey = () => "felt-sats";

  const mesh = new THREE.Mesh(geometry, material);
  mesh.onBeforeRender = (renderer, scene, camera) => {
    mesh.worldToLocal(uniforms.eyePoint.value.setFromMatrixPosition(camera.matrixWorld));
  };
  return {
    mesh,
    material,
    // unitPx: device pixels covered by one unit of the body.
    setScale(unitPx) {
      geometry.instanceCount = Math.min(count, Math.ceil(area * unitPx * unitPx * FIBRES_PER_PX));
      uniforms.fibreWidth.value = Math.max(MIN_HALF_WIDTH, HALF_WIDTH_PX / unitPx);
    },
    // The fibres keep clear of the eyes, which move and blink.
    setEye: (index, x, y, width, height) => uniforms.eyeBoxes.value[index].set(x, y, width / 2, height / 2),
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}