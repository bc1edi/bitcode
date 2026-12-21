// Bundles the 3D Sats logo viewer and, with --render, exports the brand assets:
//   node brand/logo/3d/build.mjs            -> .sats-build/sats-logo-3d/viewer.js (open brand/logo/3d/index.html)
//   node brand/logo/3d/build.mjs --render   -> PNG stills, MP4 loop, GLB and three.js JSON in brand/logo/3d/
// sats-3d.three.json is the Object JSON format: new THREE.ObjectLoader().parse(json) rebuilds the group.
// Needs the three/esbuild toolchain from site/scripts/build-sats-3d.mjs (.sats-build/three-tools)
// and Playwright (SITE_PLAYWRIGHT_MODULE, SITE_CHROMIUM, as for the site browser checks).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const toolsDir = path.join(root, ".sats-build/three-tools/node_modules");
const outDir = path.join(root, ".sats-build/sats-logo-3d");

if (!existsSync(path.join(toolsDir, "three/package.json"))) {
  console.error("Missing .sats-build/three-tools: run node site/scripts/build-sats-3d.mjs once to install three + esbuild.");
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
execFileSync(
  path.join(toolsDir, ".bin/esbuild"),
  [path.join(here, "viewer.entry.mjs"), "--bundle", "--minify", "--format=iife", "--target=es2022", "--outfile=" + path.join(outDir, "viewer.js")],
  { stdio: "inherit", env: { ...process.env, NODE_PATH: toolsDir } },
);

if (!process.argv.includes("--render")) process.exit(0);

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.SITE_PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.SITE_CHROMIUM,
  args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const viewerUrl = pathToFileURL(path.join(here, "index.html")).href;

async function openCapture({ width, height, theme, dpr = 1 }) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on("pageerror", (error) => console.error("page error:", error.message));
  await page.goto(viewerUrl + "?capture&theme=" + theme + "&dpr=" + dpr + "&w=" + width + "&h=" + height);
  await page.waitForFunction(() => typeof window.renderAt === "function");
  return page;
}

async function still(name, { width, height, theme, dpr, at = 0.6 }) {
  const page = await openCapture({ width, height, theme, dpr });
  await page.evaluate((t) => window.renderAt(t), at);
  const dataUrl = await page.evaluate(() => document.querySelector("canvas").toDataURL("image/png"));
  writeFileSync(path.join(here, name), Buffer.from(dataUrl.split(",")[1], "base64"));
  await page.close();
  console.log("wrote", name);
}

await still("sats-3d-light.png", { width: 1920, height: 800, theme: "light", dpr: 2 });
await still("sats-3d-dark.png", { width: 1920, height: 800, theme: "dark", dpr: 2 });
await still("sats-3d-transparent.png", { width: 1920, height: 800, theme: "transparent", dpr: 2 });

const glbPage = await openCapture({ width: 640, height: 320, theme: "transparent" });
const glbBytes = await glbPage.evaluate(async () => Array.from(new Uint8Array(await window.satsLogo.exportGLB())));
writeFileSync(path.join(here, "sats-3d.glb"), Buffer.from(glbBytes));
const threeJson = await glbPage.evaluate(() => window.satsLogo.exportThreeJSON());
writeFileSync(path.join(here, "sats-3d.three.json"), JSON.stringify(threeJson));
await glbPage.close();
console.log("wrote sats-3d.glb, sats-3d.three.json");

const fps = 30;
const loopSeconds = 8;
const frameDir = mkdtempSync(path.join(os.tmpdir(), "sats-3d-frames-"));
const loopPage = await openCapture({ width: 1920, height: 800, theme: "light" });
for (let frame = 0; frame < fps * loopSeconds; frame++) {
  await loopPage.evaluate((t) => window.renderAt(t), frame / fps);
  await loopPage.locator("canvas").screenshot({ path: path.join(frameDir, String(frame).padStart(4, "0") + ".png") });
}
await loopPage.close();
await browser.close();
execFileSync("ffmpeg", [
  "-v", "error", "-y", "-framerate", String(fps), "-i", path.join(frameDir, "%04d.png"),
  "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", "-preset", "slow", "-movflags", "+faststart",
  path.join(here, "sats-3d-loop.mp4"),
], { stdio: "inherit" });
rmSync(frameDir, { recursive: true });
console.log("wrote sats-3d-loop.mp4");
