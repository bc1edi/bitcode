// Authoring only: bundles site/src/live-sats and three.js into one file that is committed.
// TOOLS_MODULES: a node_modules folder with three 0.187.0 and esbuild 0.25.1.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root=fileURLToPath(new URL('../../',import.meta.url));
const modules=process.env.TOOLS_MODULES||path.join(root,'.sats-build/three-tools/node_modules');
execFileSync(path.join(modules,'.bin/esbuild'),['site/src/live-sats/index.mjs','--bundle','--minify','--format=iife','--target=es2022','--outfile=site/public/assets/site/live-sats.js'],{cwd:root,env:{...process.env,NODE_PATH:modules},stdio:'inherit'});
