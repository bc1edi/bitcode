// Development-only asset build. Install sharp locally or set SATS_SHARP_MODULE.
// Runtime consumes committed outputs and never runs this script.
import { SAT, THEME } from "../../src/design-tokens.mjs";
import { eyesSvg } from "./faces.mjs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import fs from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
const require = createRequire(import.meta.url);
const sharp = require(process.env.SATS_SHARP_MODULE || "sharp");
const root = fileURLToPath(new URL("../../", import.meta.url));
const base = path.join(root, "assets/sats");
// Four times the largest Sat in Desktop.
const DESKTOP_WIDTH = 240;
const poses = ["idle", "focus", "working", "ask", "happy", "concerned"];
const agents = [
  { id: "node", name: "Node", role: "Infrastruttura Bitcoin", color: SAT.node },
  { id: "script", name: "Script", role: "Implementazione", color: SAT.script },
  { id: "hash", name: "Hash", role: "Analisi di sicurezza", color: SAT.hash },
  { id: "merkle", name: "Merkle", role: "Orchestrazione", color: SAT.merkle },
];
const blank = (width, height) =>
  sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  });
// Bodies without eyes, rendered from the 3D felt Sats with the framing of FACE_VIEW.
const FELT = { width: 1000, height: 1040 };
const MASTER = 1024;
async function drawPose(felt, pose) {
  const drawn = await sharp(felt).composite([{ input: eyesSvg(pose, FELT.width) }]).png().toBuffer();
  return blank(FELT.height, FELT.height)
    .composite([{ input: drawn, left: (FELT.height - FELT.width) / 2, top: 0 }])
    .png()
    .toBuffer()
    .then(square => sharp(square).resize(MASTER, MASTER).png().toBuffer());
}
const sizes = [];
for (const agent of agents) {
  const dir = path.join(base, agent.id);
  await fs.mkdir(path.join(dir, "masters"), { recursive: true });
  const felt = path.join(base, "sources", `${agent.id}-felt.png`);
  const meta = await sharp(felt).metadata();
  if (!meta.hasAlpha || meta.width !== FELT.width || meta.height !== FELT.height)
    throw new Error(`Invalid felt body: ${agent.id}`);
  await sharp(felt).resize({ width: DESKTOP_WIDTH }).webp({ quality: 90 }).toFile(path.join(root, "desktop/ui/felt", `${agent.id}.webp`));
  agent.poses = {};
  for (let i = 0; i < poses.length; i++) {
    const pose = poses[i];
    const master = await drawPose(felt, pose);
    await fs.writeFile(path.join(dir, "masters", `${pose}-1024.png`), master);
    const webp = await sharp(master)
      .resize(256, 256)
      .webp({ quality: 92, effort: 6 })
      .toBuffer();
    await fs.writeFile(path.join(dir, `${pose}-256.webp`), webp);
    // Static fallbacks for every expression, not just idle.
    await sharp(master)
      .resize(256, 256)
      .png()
      .toFile(path.join(dir, `${pose}-256.png`));
    sizes.push({ agent: agent.id, pose, bytes: webp.length });
    agent.poses[pose] = `/assets/sats/${agent.id}/${pose}-256.webp`;
    if (pose === "idle") {
      await sharp(master).resize(1000, 1000).webp({ quality: 88 }).toFile(path.join(root, "assets/wallpapers/desktop/sats-scenes/assets", `${agent.id}.webp`));
      // Closer than the poses: at this size the empty border would shrink the eyes.
      await sharp(master)
        .extract({ left: 56, top: 56, width: 912, height: 912 })
        .resize(96, 96)
        .png()
        .toFile(path.join(dir, "avatar-96.png"));
    }
  }
  agent.poster = `/assets/sats/${agent.id}/idle-256.png`;
  agent.avatar = `/assets/sats/${agent.id}/avatar-96.png`;
  const frames = path.join(root, ".sats-build", agent.id);
  await fs.mkdir(frames, { recursive: true });
  const sprite = await sharp(path.join(dir, "masters/working-1024.png"))
    .resize(492, 492)
    // Single fibres would not compress and are not visible at this size.
    .blur(1.4)
    .png()
    .toBuffer();
  for (let i = 0; i < 48; i++) {
    await blank(512, 512)
      .composite([
        {
          input: sprite,
          left: 10,
          top: 10 + Math.round(3 * Math.sin((i * 2 * Math.PI) / 48)),
        },
      ])
      .png()
      .toFile(path.join(frames, `${String(i).padStart(3, "0")}.png`));
  }
  const gif = path.join(frames, "working.gif");
  const result = spawnSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-framerate",
      "16",
      "-i",
      path.join(frames, "%03d.png"),
      "-filter_complex",
      "[0:v]split[a][b];[a]palettegen=max_colors=48:reserve_transparent=1[p];[b][p]paletteuse=dither=none",
      "-loop",
      "0",
      "-gifflags",
      "0",
      gif,
    ],
    { encoding: "utf8" },
  );
  if (result.status !== 0)
    throw new Error(result.stderr || "ffmpeg is required to export GIFs");
  if ((await fs.stat(gif)).size > 2 * 1024 * 1024)
    throw new Error(`GIF budget exceeded: ${agent.id}`);
  await fs.copyFile(gif, path.join(dir, "working.gif"));
  // Product brand cards use actual bitcode tokens. Lettering remains separate from the Sat.
  const pose = await sharp(path.join(dir, "masters/idle-1024.png"))
    .resize(820, 820)
    .png()
    .toBuffer();
  for (const [theme, bg, ink, body] of [
    ["light", THEME.light.canvas, THEME.light.ink, THEME.light.body],
    ["ink", THEME.light.ink, THEME.light.canvas, THEME.light.hairlineStrong],
  ]) {
    const svg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="1280"><rect width="1280" height="1280" fill="${bg}"/><text x="72" y="108" fill="${ink}" font-family="Inter,Arial,sans-serif" font-size="54" font-weight="400">sats</text><text x="206" y="104" fill="${body}" font-family="monospace" font-size="24">by bitcode</text><text x="640" y="1100" text-anchor="middle" fill="${ink}" font-family="Inter,Arial,sans-serif" font-size="76" font-weight="400">${agent.name}</text><text x="640" y="1160" text-anchor="middle" fill="${body}" font-family="monospace" font-size="26">${agent.role}</text></svg>`,
    );
    await sharp(svg)
      .composite([{ input: pose, left: 230, top: 200 }])
      .png()
      .toFile(path.join(dir, `brand-${theme}.png`));
  }
}
const report = {
  masterPixels: 1024,
  note: "Every pose is the same felt body with other eyes, see scripts/sats/faces.mjs.",
  runtimeWebpBytes: sizes.reduce((n, a) => n + a.bytes, 0),
  initialIdleBytes: sizes
    .filter((a) => a.pose === "idle")
    .reduce((n, a) => n + a.bytes, 0),
  files: sizes,
};
if (
  report.runtimeWebpBytes > 2 * 1024 * 1024 ||
  report.initialIdleBytes > 400 * 1024 ||
  sizes.some((a) => a.bytes > 100 * 1024)
)
  throw new Error("Runtime image budget exceeded");
await fs.writeFile(
  path.join(base, "manifest.json"),
  JSON.stringify({ version: 1, agents }, null, 2) + "\n",
);
await fs.writeFile(
  path.join(base, "sizes.json"),
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify(report));
