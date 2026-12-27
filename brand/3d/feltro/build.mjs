// Bundles the felt version of the 3D Sats and of the bitcode logo and, with --render, exports their assets:
//   node "brand/3d/feltro/build.mjs"            -> .sats-build/sats-logo-3d-felt/viewer.js (open index.html)
//   node "brand/3d/feltro/build.mjs" --render   -> PNG stills, MP4 loop, GLB and three.js JSON for the row
//                                                  for each Sat in sats/<id>/ and for each logo
//                                                  in logo/<name>/; the transparent
//                                                  stills are copied to brand/sats-3d-feltro/
//   node "brand/3d/feltro/build.mjs" --stills, --models, --loops or --turns -> only that part
//   add --only=<prefix> for some of the sets: --only=logo-, --only=logo-mark-cubes, --only=sat
// The Sats are pictured from the front, from behind and three quarters from behind, where their patch shows;
// --turns is the MP4 in which they turn round to show it.
// Backgrounds are white or transparent; terminal-on-dark, whose letters are white, also gets a dark one. In the GLB and JSON files the felt is a texture, not strands.
// Needs the three/esbuild toolchain from site/scripts/build-sats-3d.mjs (.sats-build/three-tools)
// and Playwright (SITE_PLAYWRIGHT_MODULE, SITE_CHROMIUM); SITE_ANGLE=gl-egl renders on the GPU.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const toolsDir = path.join(root, ".sats-build/three-tools/node_modules");
const outDir = path.join(root, ".sats-build/sats-logo-3d-felt");
const gallery = path.join(root, "brand/sats-3d-feltro");

if (!existsSync(path.join(toolsDir, "three/package.json"))) {
  console.error("Missing .sats-build/three-tools: run node site/scripts/build-sats-3d.mjs once to install three + esbuild.");
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
execFileSync(
  path.join(toolsDir, ".bin/esbuild"),
  [path.join(here, "viewer.entry.mjs"), "--bundle", "--minify", "--format=iife", "--loader:.svg=text", "--target=es2022", "--outfile=" + path.join(outDir, "viewer.js")],
  { stdio: "inherit", env: { ...process.env, NODE_PATH: toolsDir } },
);

const everything = process.argv.includes("--render");
const wants = (part) => everything || process.argv.includes("--" + part);
if (!["stills", "models", "loops", "turns"].some(wants)) process.exit(0);

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.SITE_PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.SITE_CHROMIUM,
  args: ["--no-sandbox", "--use-angle=" + (process.env.SITE_ANGLE || "swiftshader"), "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const viewerUrl = pathToFileURL(path.join(here, "index.html")).href;

// The canvas is drawn at twice the size of the picture: the fibres are thinner than a pixel.
async function openCapture({ width, height, theme, scale = 1, subject = "" }) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  page.on("console", (message) => message.type() === "error" && console.error("console:", message.text().slice(0, 600)));
  page.on("pageerror", (error) => console.error("page error:", error.message));
  const query = "?capture&theme=" + theme + "&dpr=" + scale * 2 + "&w=" + width + "&h=" + height + subject;
  await page.goto(viewerUrl + query);
  await page.waitForFunction(() => typeof window.renderAt === "function");
  return page;
}

async function exportSet(set) {
  const { dir, prefix } = set;
  mkdirSync(dir, { recursive: true });
  if (wants("stills")) await exportStills(set);
  if (wants("models")) await exportModels(set);
  if (wants("loops")) await exportLoop(set);
  if (wants("turns") && set.turns) await exportLoop({ ...set, subject: set.subject + "&turning", ending: "-turn" });
  console.log("wrote", path.relative(root, dir) + "/" + prefix + "-*");
}

async function exportStills({ views = [{ ending: "", galleryEnding: "", yaw: 0 }], ...set }) {
  for (const view of views) await exportView(set, view);
}

async function exportView({ dir, prefix, subject, width, height, seconds = 0.6, themes = ["light", "transparent"], galleryName }, { ending, galleryEnding, yaw }) {
  for (const theme of themes) {
    const page = await openCapture({ width, height, theme, scale: 2, subject: subject + "&yaw=" + yaw });
    await page.evaluate((t) => window.renderAt(t), seconds);
    await page.locator("canvas").screenshot({ path: path.join(dir, prefix + ending + "-" + theme + ".png"), omitBackground: true });
    await page.close();
  }
  mkdirSync(gallery, { recursive: true });
  copyFileSync(path.join(dir, prefix + ending + "-transparent.png"), path.join(gallery, galleryName + galleryEnding + ".png"));
}

async function exportModels({ dir, prefix, subject }) {
  const modelPage = await openCapture({ width: 640, height: 640, theme: "transparent", subject });
  const glbBytes = await modelPage.evaluate(async () => Array.from(new Uint8Array(await window.satsLogo.exportGLB())));
  writeFileSync(path.join(dir, prefix + ".glb"), Buffer.from(glbBytes));
  const threeJson = await modelPage.evaluate(() => window.satsLogo.exportThreeJSON());
  writeFileSync(path.join(dir, prefix + ".three.json"), JSON.stringify(threeJson));
  await modelPage.close();
}

async function exportLoop({ dir, prefix, subject, width, height, loopTheme = "light", ending = "-loop" }) {
  const fps = 30;
  const loopSeconds = 8;
  const frameDir = mkdtempSync(path.join(outDir, "frames-"));
  const loopPage = await openCapture({ width, height, theme: loopTheme, subject });
  for (let frame = 0; frame < fps * loopSeconds; frame++) {
    await loopPage.evaluate((t) => window.renderAt(t), frame / fps);
    await loopPage.locator("canvas").screenshot({ path: path.join(frameDir, String(frame).padStart(4, "0") + ".png") });
  }
  await loopPage.close();
  execFileSync("ffmpeg", [
    "-v", "error", "-y", "-framerate", String(fps), "-i", path.join(frameDir, "%04d.png"),
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", "-preset", "slow", "-movflags", "+faststart",
    path.join(dir, prefix + ending + ".mp4"),
  ], { stdio: "inherit" });
  rmSync(frameDir, { recursive: true });
}

const views = [
  { ending: "", galleryEnding: "", yaw: 0 },
  { ending: "-back", galleryEnding: "-retro", yaw: Math.PI },
  { ending: "-back-angle", galleryEnding: "-retro-tre-quarti", yaw: Math.PI - 0.42 },
];
const satsSets = [
  { dir: here, prefix: "sats-3d", subject: "", width: 1920, height: 800, galleryName: "sats-fila" },
  ...["node", "script", "hash", "merkle"].map((sat) => ({
    dir: path.join(here, "sats", sat), prefix: "sat-" + sat, subject: "&sat=" + sat, width: 1080, height: 1080, galleryName: "sat-" + sat,
  })),
].map((set) => ({ ...set, views, turns: true }));
const logoSets = [
  { name: "mark", width: 1080, height: 1080 },
  { name: "mark-ink", width: 1080, height: 1080 },
  { name: "mark-cubes", width: 1080, height: 1080 },
  { name: "mark-ink-cubes", width: 1080, height: 1080 },
  { name: "terminal", width: 1920, height: 560 },
  { name: "terminal-on-dark", width: 1920, height: 560, themes: ["light", "dark", "transparent"], loopTheme: "dark" },
].map(({ name, ...set }) => ({
  ...set, dir: path.join(here, "logo", name), prefix: "logo-" + name, subject: "&logo=" + name, seconds: 0, galleryName: "logo-" + name,
}));
const only = process.argv.find((argument) => argument.startsWith("--only="))?.slice("--only=".length) ?? "";
for (const set of [...satsSets, ...logoSets].filter(({ prefix }) => prefix.startsWith(only))) await exportSet(set);
await browser.close();
