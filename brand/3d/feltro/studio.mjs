import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export const THEMES = {
  light: { background: "#ffffff", shadow: 0.2 },
  dark: { background: "#0b0e11", shadow: 0.5 },
  transparent: { background: null, shadow: 0.2 },
};

export const LOOP_SECONDS = 8;

// The renderer, lights and backdrop shared by everything made of felt.
export function createStudio(canvas, { pixelRatio, preserveDrawingBuffer }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer });
  renderer.setPixelRatio(pixelRatio);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.setClearColor(0x000000, 0);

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
  scene.add(new THREE.HemisphereLight("#ffffff", "#d8cfc4", 0.45));
  return { renderer, scene };
}

export function contactShadow(width, depth, floorY) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  gradient.addColorStop(0, "rgba(0,0,0,1)");
  gradient.addColorStop(0.45, "rgba(0,0,0,0.45)");
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(width, depth),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, opacity: 0.2 }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = floorY;
  shadow.renderOrder = -1;
  return shadow;
}

export const isDark = (color) => new THREE.Color(color).getHSL({}).l < 0.2;

// Model files cannot hold the strand shader: there the felt is a tiled colour and normal map with a sheen.
export function feltMaterial(name, color, maps) {
  const dye = new THREE.Color(color);
  const material = new THREE.MeshPhysicalMaterial({
    color, ...maps, roughness: 0.95, sheen: 0.6, sheenRoughness: 0.6, sheenColor: isDark(dye) ? new THREE.Color("#8a8a86") : dye,
  });
  material.name = name + "-felt";
  return material;
}
