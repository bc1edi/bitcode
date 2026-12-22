import * as THREE from "three";
// A square of crossed fibres, used as relief on everything that carries no real ones.
export function feltTexture(random) {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  context.fillStyle = "#808080";
  context.fillRect(0, 0, size, size);
  for (let i = 0; i < 2600; i++) {
    const shade = Math.round(random() * 255);
    const angle = random() * Math.PI * 2;
    const x = random() * size;
    const y = random() * size;
    context.strokeStyle = `rgb(${shade} ${shade} ${shade} / .35)`;
    context.beginPath();
    context.moveTo(x, y);
    context.quadraticCurveTo(x + 6 * random(), y + 6 * random(), x + 11 * Math.cos(angle), y + 11 * Math.sin(angle));
    context.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}
