import * as THREE from "three";

// High-definition fur: every strand is a bent, tapered ribbon that faces the camera. It takes the same
// calls as the shell fur in fur.mjs, costs far more triangles, and is meant for stills and video.
const SEGMENTS = 5;
const CLUMP_SIZE = 2.6;
const MAX_BLOCKERS = 6;

// How far a point is from the nearest blocker, in units; negative inside one.
const BLOCKERS = /* glsl */ `
uniform int blockerCount;
uniform mat4 blockerFrames[${MAX_BLOCKERS}];
uniform vec4 blockerShapes[${MAX_BLOCKERS}];
uniform float blockerTapers[${MAX_BLOCKERS}];

float distanceToBlockers(vec3 point) {
  float nearest = 1e3;
  for (int i = 0; i < ${MAX_BLOCKERS}; i++) {
    if (i >= blockerCount) break;
    vec4 shape = blockerShapes[i];
    vec3 q = (blockerFrames[i] * vec4(point, 1.0)).xyz;
    q.x /= max(0.2, 1.0 - blockerTapers[i] * q.y / shape.y);
    vec3 r = pow(abs(q) / shape.xyz, vec3(shape.w));
    nearest = min(nearest, (pow(r.x + r.y + r.z, 1.0 / shape.w) - 1.0) * min(shape.x, min(shape.y, shape.z)));
  }
  return nearest;
}
`;

const VERTEX_HEAD = /* glsl */ `
${BLOCKERS}
attribute vec3 root;
attribute vec3 grain;
attribute vec3 clump;
attribute vec4 seed;
uniform float furLength;
uniform float strandWidth;
uniform float seamCrop;
uniform vec3 furLag;
uniform vec3 eyePoint;
uniform vec4 eyeBoxes[2];
uniform vec2 eyeTurns[2];
varying float vAlong;
varying float vTone;
varying float vSynthetic;
varying vec3 vPlace;

float distanceToEye(vec2 p, int i) {
  vec2 q = p - eyeBoxes[i].xy;
  q = vec2(q.x * eyeTurns[i].x + q.y * eyeTurns[i].y, q.y * eyeTurns[i].x - q.x * eyeTurns[i].y);
  float corner = min(eyeBoxes[i].z, eyeBoxes[i].w);
  vec2 d = abs(q) - eyeBoxes[i].zw + corner;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - corner;
}
`;

const VERTEX_NORMAL = /* glsl */ `
vec3 comb = vec3(root.x * 0.012, -0.5 + root.y * 0.006, 0.0);
comb.x += 0.4 * sin(root.y * 0.085 + root.x * 0.05 + 1.3);
comb.y += 0.3 * sin(root.x * 0.12 - root.y * 0.04);
comb -= grain * dot(comb, grain);
vec3 stray = seed.xyz - grain * dot(seed.xyz, grain);
float fringe = 1.0;
vec3 away = vec3(0.0);
if (root.z > 0.0) {
  for (int i = 0; i < 2; i++) {
    float gap = distanceToEye(root.xy, i);
    fringe *= smoothstep(-0.6, 5.0, gap);
    away += vec3(normalize((root.xy - eyeBoxes[i].xy) / eyeBoxes[i].zw + 1e-4), 0.0) * (1.0 - smoothstep(0.0, 7.0, gap));
  }
}
away -= grain * dot(away, grain);
float along = position.y;
// Tennis-ball cloth: about two thirds crimped, matte wool and one third finer, straighter, glossier nylon.
float synthetic = step(0.66, fract(seed.x * 9.17 + seed.w * 3.3));
vSynthetic = synthetic;
float loose = step(0.93, fract(seed.w * 13.7));
float reach = furLength * mix(0.7, 1.05, seed.w) * (1.0 + 0.4 * loose) * mix(0.25, 1.0, fringe) * step(0.001, fringe);
// Cropped next to a blocker, so that no tip hangs in front of it.
reach *= mix(1.0, mix(0.16, 1.0, smoothstep(0.0, 3.4, distanceToBlockers(root))), seamCrop);
// The nap of felt: fibres lie in every direction and curl, with no parting and no tufts.
vec3 lean = stray * 1.35 + comb * 0.08 + away * 0.2;
vec3 curl = cross(grain, stray) * sin(along * mix(7.5, 2.5, synthetic) + seed.w * 6.28) * mix(0.62, 0.18, synthetic) * along;
vec3 strandPoint = root + reach * (grain * (along - 0.5 * along * along) + lean * along * along + curl) + clump * 0.12 * min(1.0, reach / furLength) * along + furLag * along * along;
vec3 tangent = normalize(grain * (1.0 - 0.4 * along) + lean * 2.0 * along + 1e-4);
vec3 across = normalize(cross(tangent, eyePoint - strandPoint));
strandPoint += across * position.x * strandWidth * mix(1.25, 0.7, synthetic) * (1.0 - 0.88 * along * along) * step(0.001, fringe);
vPlace = strandPoint;
vAlong = along;
vTone = fract(seed.w * 7.31 + seed.x * 3.7);
// Lit mostly as the soft body under the fur, so that no strand turns black on its own.
vec3 objectNormal = normalize(grain + stray * 0.5 + across * position.x * 0.35);
`;

const FRAGMENT_HEAD = /* glsl */ `
uniform float rootShade;
uniform float nap;
uniform float seamCrop;
${BLOCKERS}
uniform vec4 trimShape;
varying float vAlong;
varying float vTone;
varying float vSynthetic;
varying vec3 vPlace;
`;

const FRAGMENT_COLOR = /* glsl */ `
#include <color_fragment>
if (trimShape.w > 0.0) {
  vec3 t = pow(abs(vPlace) / trimShape.xyz, vec3(trimShape.w));
  if (t.x + t.y + t.z > 1.0) discard;
}
float gap = distanceToBlockers(vPlace);
if (gap < 0.0) discard;
float seam = smoothstep(-0.6, 2.4, gap);
vec3 dye = diffuseColor.rgb;
diffuseColor.rgb = dye * mix(rootShade, 1.08, smoothstep(0.05, 0.95, vAlong)) * mix(0.74, 1.16, vTone);
diffuseColor.rgb = mix(diffuseColor.rgb, sqrt(dye), 0.1 * smoothstep(0.6, 1.0, vAlong) * vTone);
// Wool takes the dye unevenly; nylon stays clean and a little lighter.
float heather = fract(vTone * 17.3);
diffuseColor.rgb *= mix(mix(0.8, 1.06, heather), 1.12, vSynthetic);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))) * 1.25, (1.0 - vSynthetic) * 0.12 * step(0.7, heather));
diffuseColor.rgb *= mix(1.0, mix(0.7, 1.0, seam), seamCrop);
`;

// Light passes through the fibres: a floor under the shadows and a halo along the outline.
const FRAGMENT_LIGHT = /* glsl */ `
float facing = clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0);
outgoingLight += diffuseColor.rgb * (0.07 + 0.42 * pow(1.0 - facing, 2.4) * vAlong);
outgoingLight += nap * smoothstep(0.3, 1.0, vAlong) * vTone * vTone * (0.5 + 0.5 * normalize(vNormal).y);
#include <opaque_fragment>
`;

function generator(state) {
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function ribbon() {
  const positions = [];
  const indices = [];
  for (let i = 0; i <= SEGMENTS; i++) positions.push(-1, i / SEGMENTS, 0, 1, i / SEGMENTS, 0);
  for (let i = 0; i < SEGMENTS; i++) indices.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  return { positions, indices };
}

// Strands lean towards the nearest tuft centre, which is what makes plush read as fur and not as felt.
function tuftOffset(point, normal, target) {
  const cell = point.map((value) => Math.floor(value / CLUMP_SIZE));
  let nearest = Infinity;
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++)
      for (let dz = -1; dz <= 1; dz++) {
        const corner = [cell[0] + dx, cell[1] + dy, cell[2] + dz];
        const jitter = (axis) => {
          const value = Math.sin(corner[0] * 127.1 + corner[1] * 311.7 + corner[2] * 74.7 + axis * 53.3) * 43758.5453;
          return value - Math.floor(value);
        };
        const offset = corner.map((value, axis) => (value + jitter(axis)) * CLUMP_SIZE - point[axis]);
        const out = offset[0] * normal[0] + offset[1] * normal[1] + offset[2] * normal[2];
        const flat = offset.map((value, axis) => value - out * normal[axis]);
        const distance = Math.hypot(...flat) + Math.abs(out) * 0.6;
        if (distance < nearest) {
          nearest = distance;
          target.splice(0, 3, ...flat);
        }
      }
  const limit = Math.min(1, (CLUMP_SIZE * 0.7) / Math.max(1e-6, Math.hypot(...target)));
  for (let axis = 0; axis < 3; axis++) target[axis] *= limit;
}

function plant(body, density, seed, keepsClear) {
  const random = generator(0x5a75 + seed);
  const { position, normal } = body.attributes;
  const index = body.index;
  const corners = [0, 1, 2].map(() => new THREE.Vector3());
  const normals = [0, 1, 2].map(() => new THREE.Vector3());
  const edge = new THREE.Vector3();
  const other = new THREE.Vector3();
  const roots = [];
  const grains = [];
  const clumps = [];
  const seeds = [];
  const tuft = [0, 0, 0];
  for (let face = 0; face < index.count; face += 3) {
    for (let i = 0; i < 3; i++) {
      corners[i].fromBufferAttribute(position, index.getX(face + i));
      normals[i].fromBufferAttribute(normal, index.getX(face + i));
    }
    const area = edge.subVectors(corners[1], corners[0]).cross(other.subVectors(corners[2], corners[0])).length() / 2;
    for (let count = Math.floor(area * density + random()); count > 0; count--) {
      let u = random();
      let v = random();
      if (u + v > 1) [u, v] = [1 - u, 1 - v];
      const blend = (list, axis) => list[0][axis] * (1 - u - v) + list[1][axis] * u + list[2][axis] * v;
      const point = ["x", "y", "z"].map((axis) => blend(corners, axis));
      const grain = ["x", "y", "z"].map((axis) => blend(normals, axis));
      const size = Math.hypot(...grain) || 1;
      for (let axis = 0; axis < 3; axis++) grain[axis] /= size;
      const character = [random() * 2 - 1, random() * 2 - 1, random() * 2 - 1, random()];
      if (keepsClear?.(...point)) continue;
      tuftOffset(point, grain, tuft);
      roots.push(...point);
      grains.push(...grain);
      clumps.push(...tuft);
      seeds.push(...character);
    }
  }
  return { roots, grains, clumps, seeds };
}

// keepsClear(x, y, z) tells where no strand may grow, under a patch or along a line of stitches.
export function createStrands(bodyGeometry, color, { length, density = 24, width = 0.075, rootShade = 0.6, nap = 0, flushSeams = false, seed = 0, keepsClear }) {
  const { positions, indices } = ribbon();
  const { roots, grains, clumps, seeds } = plant(bodyGeometry, density, seed, keepsClear);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  // The shader ignores these normals, but without them three.js switches to flat shading.
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(positions.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  geometry.setIndex(indices);
  geometry.setAttribute("root", new THREE.InstancedBufferAttribute(new Float32Array(roots), 3));
  geometry.setAttribute("grain", new THREE.InstancedBufferAttribute(new Float32Array(grains), 3));
  geometry.setAttribute("clump", new THREE.InstancedBufferAttribute(new Float32Array(clumps), 3));
  geometry.setAttribute("seed", new THREE.InstancedBufferAttribute(new Float32Array(seeds), 4));
  geometry.instanceCount = roots.length / 3;

  const uniforms = {
    furLength: { value: length },
    strandWidth: { value: width },
    rootShade: { value: rootShade },
    // Light caught by the fibre tips whatever the dye: without it black felt shows no fibres at all.
    nap: { value: nap },
    // Flush seams keep the pile at full height up to the line, for two colours on one even surface.
    seamCrop: { value: flushSeams ? 0 : 1 },
    furLag: { value: new THREE.Vector3() },
    eyePoint: { value: new THREE.Vector3() },
    eyeBoxes: { value: [new THREE.Vector4(1e3, 0, 1, 1), new THREE.Vector4(1e3, 0, 1, 1)] },
    eyeTurns: { value: [new THREE.Vector2(1, 0), new THREE.Vector2(1, 0)] },
    trimShape: { value: new THREE.Vector4(1, 1, 1, 0) },
    blockerCount: { value: 0 },
    blockerFrames: { value: Array.from({ length: MAX_BLOCKERS }, () => new THREE.Matrix4()) },
    blockerShapes: { value: Array.from({ length: MAX_BLOCKERS }, () => new THREE.Vector4(1, 1, 1, 2)) },
    blockerTapers: { value: new Array(MAX_BLOCKERS).fill(0) },
  };
  let blockers = [];
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.7, envMapIntensity: 1.1, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      VERTEX_HEAD +
      shader.vertexShader
        .replace("#include <beginnormal_vertex>", VERTEX_NORMAL)
        .replace("#include <begin_vertex>", "vec3 transformed = strandPoint;");
    shader.fragmentShader =
      FRAGMENT_HEAD +
      shader.fragmentShader
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(0.98, 0.42, vSynthetic);")
        .replace("#include <normal_fragment_maps>", "normal = normalize(vNormal);")
        .replace("#include <color_fragment>", FRAGMENT_COLOR)
        .replace("#include <opaque_fragment>", FRAGMENT_LIGHT);
  };
  material.customProgramCacheKey = () => "sats-strand-fur";

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.onBeforeRender = (renderer, scene, camera) => {
    mesh.worldToLocal(uniforms.eyePoint.value.setFromMatrixPosition(camera.matrixWorld));
    blockers.forEach(({ object }, i) => uniforms.blockerFrames.value[i].copy(object.matrixWorld).invert().multiply(mesh.matrixWorld));
  };
  return {
    mesh,
    // No strand grows into a blocker, so two furs meet along a clean line. Each is { object, shape, grow }:
    // a solid from solids.mjs, in the space of object, thickened by grow for its own fur.
    setBlockers(list) {
      if (list.length > MAX_BLOCKERS) throw new Error("Too many fur blockers: " + list.length);
      blockers = list;
      uniforms.blockerCount.value = list.length;
      list.forEach(({ shape, grow }, i) => {
        uniforms.blockerShapes.value[i].set(shape.rx + grow, shape.ry + grow, shape.rz + grow, shape.power ?? 2);
        uniforms.blockerTapers.value[i] = shape.taper ?? 0;
      });
    },
    // Shaves the fur to an even height, level with the edge that setBlockers cuts into its neighbours.
    setTrim: ({ rx, ry, rz, power = 2 }, grow) => uniforms.trimShape.value.set(rx + grow, ry + grow, rz + grow, power),
    setLag: (x, y, z) => uniforms.furLag.value.set(x, y, z),
    setEye(index, x, y, boxWidth, boxHeight, angle) {
      uniforms.eyeBoxes.value[index].set(x, y, Math.max(boxWidth / 2, 1e-3), Math.max(boxHeight / 2, 1e-3));
      uniforms.eyeTurns.value[index].set(Math.cos(angle), Math.sin(angle));
    },
  };
}
