// Development QA only: scrolls the whole page on phone widths and fails if a sharp Sat covers text or a box.
// Needs a GPU-backed Chromium. Same variables as browser-check.mjs.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.SITE_PLAYWRIGHT_MODULE||'playwright');
const base=process.env.SITE_URL||'http://127.0.0.1:4173';
const browser=await chromium.launch({headless:true,executablePath:process.env.SITE_CHROMIUM,args:['--no-sandbox','--enable-gpu','--ignore-gpu-blocklist','--use-angle=gl','--enable-features=Vulkan']});
try{
 for(const path of ['/','/it/'])for(const width of [360,390,430]){
  const context=await browser.newContext({viewport:{width,height:800},isMobile:true,hasTouch:true,deviceScaleFactor:2,locale:'en-US'});
  const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.goto(base+path);await page.waitForFunction(()=>window.liveSats&&!document.querySelector('.intro'));await page.waitForTimeout(1500);
  const result=await page.evaluate(async()=>{
   const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
   window.liveSats.resetCounters();
   for(const step of [40,-90]){
    const end=document.documentElement.scrollHeight-innerHeight;
    for(let y=step>0?0:end;step>0?y<=end:y>=0;y+=step){scrollTo({top:y,behavior:'instant'});await nextFrame();await nextFrame();}
   }
   const {pairs,overText,overBoxes,frames,worst}=window.liveSats.stats().counters;
   return {counters:{pairs,overText,overBoxes},frames,worst,overflow:document.documentElement.scrollWidth-innerWidth};
  });
  assert.ok(result.frames>100,'The layer is running');
  assert.deepEqual(result.counters,{pairs:0,overText:0,overBoxes:0},`${path} ${width}px: ${JSON.stringify(result.worst)}`);
  assert.equal(result.overflow,0);assert.deepEqual(errors,[]);
  console.log(`✓ ${path} ${width}px: ${result.frames} frames, no Sat over text or boxes`);
  await context.close();
 }
}finally{await browser.close();}
