import { createSatsBackground } from "./sats-background.mjs";

// Section hosts, card docks and moving areas are marked in index.template.html
// with data-sats-host, data-sats-dock and data-sats-live.
document.querySelectorAll(".brand").forEach((el) => (el.dataset.satsAvoid = ""));

// A software renderer blocks the page for over a second and drops frames, so it gets the still images.
function hasGpu() {
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl) return false;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return !/swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}

const root = document.documentElement;
const layer = document.createElement("div");
layer.className = "sats-bg";
layer.setAttribute("aria-hidden", "true");
document.body.prepend(layer);
root.classList.add("sats-3d");
try {
  if (!hasGpu()) throw new Error("no GPU");
  const background = createSatsBackground(layer, { mode: "crowd", seed: 21 });
  // Read by site/scripts/live-sats-check.mjs.
  window.liveSats = background;
} catch (error) {
  // Without WebGL the cards keep their still images.
  layer.remove();
  root.classList.remove("sats-3d");
  console.info("Live Sats are off:", error.message);
}
