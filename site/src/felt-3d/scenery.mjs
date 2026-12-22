import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { feltTexture } from "./cloth.mjs";
import { clamp, mix, mulberry32, smoothstep } from "./maths.mjs";

// What the camera flies past between two chapters: terraced hills of felt cubes, wool clouds,
// loose cubes and a ringed planet. Colours sampled from the landscape behind the page.
const HILLS = ["#a98fcb", "#8fbf4d", "#6fa9d6", "#e79a52", "#ddd5c7"];
const CUBE = 30;
const TERRACES = 4;
const PLANET_FLIGHTS = [3, 7];
const REACH = 2600;

// Cubes hidden under the next terrace are left out.
function hillCubes(random) {
  const phases = [random() * 6, random() * 6];
  const radius = (terrace, angle) => 1.7 + terrace * 1.75 + 0.55 * Math.sin(angle * 3 + phases[0]) + 0.4 * Math.sin(angle * 5 + phases[1]);
  const inside = (terrace, x, z) => Math.hypot(x, z * 1.15) <= radius(terrace, Math.atan2(z, x));
  const cubes = [];
  for (let terrace = 0; terrace < TERRACES; terrace++) {
    const reach = Math.ceil(3 + terrace * 1.75);
    for (let x = -reach; x <= reach; x++) {
      for (let z = -reach; z <= reach; z++) {
        const covered = terrace > 0 && inside(terrace - 1, x, z);
        if (inside(terrace, x, z) && !covered) cubes.push([x, -terrace + (random() - 0.5) * 0.12, z]);
      }
    }
  }
  return cubes;
}

export function createScenery({ pathFrame, flights, light, clouds }) {
  const random = mulberry32(7);
  const group = new THREE.Group();
  const cube = new RoundedBoxGeometry(CUBE, CUBE, CUBE, light ? 1 : 2, 4.5);
  const texture = feltTexture(random);
  const cloth = new THREE.MeshPhysicalMaterial({ roughness: 1, bumpMap: texture, bumpScale: 2.2, sheen: 0.7, sheenRoughness: 0.6, sheenColor: new THREE.Color("#ffffff") });
  const shapes = Array.from({ length: 4 }, () => hillCubes(random));
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();

  const place = (object, along, x, y) => {
    pathFrame(along, position, rotation);
    object.position.set(x, y, 0).applyQuaternion(rotation).add(position);
    return object;
  };
  const tint = (mesh, index, base) => mesh.setColorAt(index, color.set(base).offsetHSL((random() - 0.5) * 0.015, 0, (random() - 0.5) * 0.07));

  function hill(cubes, base) {
    const mesh = new THREE.InstancedMesh(cube, cloth, cubes.length);
    cubes.forEach(([x, y, z], i) => {
      mesh.setMatrixAt(i, matrix.makeTranslation(x * CUBE, y * CUBE, z * CUBE));
      tint(mesh, i, base);
    });
    return mesh;
  }

  function planet(base, ringColors) {
    const body = new THREE.Group();
    const bands = document.createElement("canvas");
    bands.width = 8;
    bands.height = 128;
    const context = bands.getContext("2d");
    for (let y = 0; y < 128; y++) {
      context.fillStyle = "#" + color.set(base).offsetHSL(0, 0, 0.07 * Math.sin(y * 0.21) + 0.03 * Math.sin(y * 0.63)).getHexString();
      context.fillRect(0, y, 8, 1);
    }
    const map = new THREE.CanvasTexture(bands);
    map.colorSpace = THREE.SRGBColorSpace;
    const bump = texture.clone();
    bump.repeat.set(9, 5);
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(150, 48, 32), new THREE.MeshPhysicalMaterial({ map, roughness: 1, bumpMap: bump, bumpScale: 3, sheen: 0.8, sheenRoughness: 0.5, sheenColor: new THREE.Color("#ffffff") }));
    const count = light ? 90 : 150;
    const ring = new THREE.InstancedMesh(cube, cloth, count);
    const turn = new THREE.Quaternion();
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const radius = 215 + random() * 62;
      const size = 0.35 + random() * 0.4;
      turn.setFromAxisAngle(new THREE.Vector3(random(), random(), random()).normalize(), random() * 3);
      ring.setMatrixAt(i, matrix.compose(new THREE.Vector3(Math.cos(angle) * radius, (random() - 0.5) * 14, Math.sin(angle) * radius), turn, new THREE.Vector3(size, size, size)));
      tint(ring, i, ringColors[i % ringColors.length]);
    }
    body.add(sphere, ring);
    body.rotation.set(0.38, 0, -0.32);
    body.userData.ring = ring;
    return body;
  }

  const stages = Array.from({ length: flights }, (_, flight) => {
    const stage = new THREE.Group();
    const hills = [];
    const puffs = [];
    const hillCount = light ? 3 : 5;
    for (let i = 0; i < hillCount; i++) {
      const side = i % 2 ? 1 : -1;
      const mesh = hill(shapes[(flight + i) % shapes.length], HILLS[(flight * 2 + i) % HILLS.length]);
      const scale = (0.95 + random() * 0.6) * (light ? 0.55 : 1);
      place(mesh, flight + 0.62 + i * 0.24, side * (150 + random() * 330), -235 - random() * 70);
      mesh.scale.setScalar(scale);
      mesh.rotation.y = random() * 3;
      hills.push({ mesh, y: mesh.position.y, delay: random() * 0.25 });
      stage.add(mesh);
    }
    for (let i = 0; i < (light ? 3 : 5); i++) {
      const side = (i + flight) % 2 ? 1 : -1;
      const { map, ratio } = clouds[(flight + i) % clouds.length];
      const material = new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, toneMapped: false, fog: false });
      const sprite = new THREE.Sprite(material);
      const width = 210 + random() * 190;
      sprite.scale.set(width, width / ratio, 1);
      place(sprite, flight + 0.5 + i * 0.22, side * (190 + random() * 260), 40 + random() * 170);
      puffs.push({ sprite, x: sprite.position.x, phase: random() * 6 });
      stage.add(sprite);
    }
    const crumbCount = light ? 8 : 18;
    const crumbs = new THREE.InstancedMesh(cube, cloth, crumbCount);
    const anchor = new THREE.Object3D();
    for (let i = 0; i < crumbCount; i++) {
      const angle = random() * Math.PI * 2;
      const radius = 170 + random() * 260;
      place(anchor, flight + 0.3 + random(), Math.cos(angle) * radius, Math.sin(angle) * radius * 0.6);
      anchor.rotation.set(random() * 3, random() * 3, 0);
      anchor.scale.setScalar(0.18 + random() * 0.34);
      anchor.updateMatrix();
      crumbs.setMatrixAt(i, anchor.matrix);
      tint(crumbs, i, HILLS[i % HILLS.length]);
    }
    crumbs.frustumCulled = false;
    stage.add(crumbs);
    let world = null;
    if (PLANET_FLIGHTS.includes(flight)) {
      world = planet(flight === PLANET_FLIGHTS[0] ? "#e8c9ad" : "#b9c8dd", [HILLS[0], HILLS[2], HILLS[3], HILLS[4]]);
      place(world, flight + 1.15, flight === PLANET_FLIGHTS[0] ? 330 : -340, 130);
      stage.add(world);
    }
    group.add(stage);
    return { stage, hills, puffs, crumbs, world };
  });

  return {
    group,
    // lift: 0 while a chapter is read, 1 in the middle of a flight.
    update(along, lift, time, camera) {
      stages.forEach(({ stage, hills, puffs, crumbs, world }, flight) => {
        stage.visible = lift > 0.004 && along > flight - 1.05 && along < flight + 2;
        if (!stage.visible) return;
        for (const { mesh, y, delay } of hills) mesh.position.y = y - 420 * (1 - smoothstep(delay, delay + 0.7, lift));
        for (const { sprite, x, phase } of puffs) {
          const distance = sprite.position.distanceTo(camera.position);
          sprite.position.x = x + 16 * Math.sin(time * 0.22 + phase);
          sprite.material.opacity = lift * smoothstep(120, 380, distance) * (1 - smoothstep(REACH * 0.6, REACH, distance));
        }
        crumbs.visible = lift > 0.35;
        if (!world) return;
        world.scale.setScalar(mix(0.001, 1, clamp(lift, 0, 1)));
        world.userData.ring.rotation.y = time * 0.12;
      });
    },
  };
}
