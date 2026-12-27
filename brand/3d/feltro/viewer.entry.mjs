import { createBitcodeLogo } from "./bitcode-logo-3d.mjs";
import { createSatsLogo } from "./sats-logo-3d.mjs";

const canvas = document.querySelector("canvas");
const params = new URLSearchParams(location.search);
const options = {
  theme: params.get("theme") || "light",
  pixelRatio: Number(params.get("dpr")) || Math.min(devicePixelRatio, 2),
  preserveDrawingBuffer: params.has("capture"),
};
const logo = params.has("logo")
  ? createBitcodeLogo(canvas, { ...options, name: params.get("logo") })
  : createSatsLogo(canvas, { ...options, only: params.get("sat"), yaw: Number(params.get("yaw")), turning: params.has("turning") });

function fit() {
  logo.resize(canvas.clientWidth, canvas.clientHeight);
}
addEventListener("resize", fit);
fit();

window.satsLogo = logo;

if (params.has("capture")) {
  window.renderAt = (seconds) => logo.render(seconds);
  logo.render(0);
} else {
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  canvas.addEventListener("pointermove", (event) => {
    const box = canvas.getBoundingClientRect();
    logo.setPointerGaze({
      x: ((event.clientX - box.left) / box.width) * 2 - 1,
      y: -(((event.clientY - box.top) / box.height) * 2 - 1),
    });
  });
  canvas.addEventListener("pointerleave", () => logo.setPointerGaze(null));
  document.querySelectorAll("[data-theme]").forEach((button) =>
    button.addEventListener("click", () => {
      document.body.dataset.theme = button.dataset.theme;
      logo.setTheme(button.dataset.theme);
    }),
  );
  const start = performance.now();
  const frame = (now) => {
    logo.render(reducedMotion ? 0 : (now - start) / 1000);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
