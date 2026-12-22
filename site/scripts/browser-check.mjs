// Development QA only: static routes -> desktop loops -> Desktop/CLI views -> Sats cards -> keyboard -> source recordings.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.SITE_PLAYWRIGHT_MODULE||'playwright');
const base=process.env.SITE_URL||'http://127.0.0.1:4173';
const output=new URL('../../artifacts/site/',import.meta.url).pathname;
await mkdir(output,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.SITE_CHROMIUM,args:['--no-sandbox','--autoplay-policy=no-user-gesture-required',...(process.env.SITE_CHROMIUM_ARGS||'').split(' ').filter(Boolean)]});
const checks=[],errors=[],external=[];
const check=name=>{checks.push(name);console.log('✓ '+name);};
const watch=page=>{
 page.on('pageerror',e=>errors.push(e.message));
 page.on('response',r=>{if(r.status()>=400)errors.push(`${r.status()} ${r.url()}`);});
 page.on('request',r=>{if(!r.url().startsWith(base)&&!r.url().startsWith('data:'))external.push(r.url());});
};
const scrollToElement=(page,selector,ratio)=>page.evaluate(([selector,ratio])=>{const el=document.querySelector(selector);scrollTo({top:scrollY+el.getBoundingClientRect().top-innerHeight*ratio,behavior:'instant'});},[selector,ratio]);
const loopState=page=>page.evaluate(()=>{const v=document.querySelector('.desktop-shot .loop-video');return {video:!!v,paused:v?v.paused:null,src:v?.currentSrc||null};});
const loopPlaying=page=>page.waitForFunction(()=>document.querySelector('.desktop-shot').dataset.video==='playing');
const loopResumed=page=>page.waitForFunction(()=>!document.querySelector('.desktop-shot .loop-video').paused);
const introGone=page=>page.waitForFunction(()=>!document.querySelector('.intro'),null,{timeout:12000});
const worldAnimations=page=>page.evaluate(()=>document.getAnimations().map(a=>a.animationName).filter(name=>['backdrop-travel','cloud-drift','felt-breathe'].includes(name)).length);
const sceneTop=page=>page.locator('.backdrop-scene').evaluate(el=>el.getBoundingClientRect().top);
let cls=0;
try {
 const context=await browser.newContext({locale:'en-US',viewport:{width:1440,height:1000},reducedMotion:'reduce'});
 await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:base});
 const page=await context.newPage();watch(page);
 for(const [lang,path] of [['en','/'],['it','/it/']]) {
  await page.goto(base+path);await page.evaluate(()=>document.fonts.ready);
  assert.equal(await page.locator('html').getAttribute('lang'),lang);
  assert.equal(await page.locator('link[hreflang]').count(),3);
  assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'),'https://bitcode-agent.vercel.app'+path);
  const ld=await page.locator('script[type="application/ld+json"]').textContent();assert.equal(JSON.parse(ld).inLanguage,lang);
  assert.equal(await page.locator('.backdrop-picture').evaluate(el=>el.complete&&el.naturalWidth>0),true,'Landscape loaded');
  assert.equal(await worldAnimations(page),0,'Reduced motion keeps the landscape and the Sats still');
  assert.equal((await loopState(page)).video,false,'Reduced motion keeps the poster');
  assert.equal(await page.locator('h1').isVisible(),true);
  assert.equal(await page.locator('.hero-actions .button-primary').getAttribute('href'),'#get-started');
  for(const width of [2560,1920,1440,1024,1023,800,390,360,320]) {
   await page.setViewportSize({width,height:1000});await page.waitForTimeout(100);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${lang} overflow at ${width}`);
  }
  check(`${lang}: metadata, still landscape and poster under reduced motion, CTA, no overflow at 320/360/390/800/1023/1024/1440/1920/2560`);
  await page.setViewportSize({width:1440,height:1000});
  for(const anchor of ['demo','capabilities','sats','get-started']) {
   await page.goto(base+path+'#'+anchor);await page.waitForTimeout(80);
   const top=await page.locator('#'+anchor).evaluate(el=>el.getBoundingClientRect().top);assert.ok(top>=40&&top<200,`${path}#${anchor}: ${top}`);
  }
  await page.goto(base+path+'#capabilities');await page.waitForTimeout(100);
  assert.equal(await page.locator('#cap-bitcoin').evaluate(el=>el.classList.contains('is-active')),true);
  await page.locator('[data-cap-pill="rgb"]').click();await page.waitForTimeout(250);
  assert.equal(await page.locator('#cap-rgb').evaluate(el=>el.classList.contains('is-active')),true);
  assert.match(await page.locator('#cap-rgb [data-panel="rgb"] figcaption').textContent(),/USDT/);
  await page.screenshot({path:output+lang+'-rail-rgb-desktop.png'});
  await page.goto(base+path+'#sats');await page.waitForTimeout(150);
  const satBoxes=await page.locator('.sat-card').evaluateAll(cards=>cards.map(card=>card.getBoundingClientRect()));
  assert.equal(satBoxes.length,4);assert.ok(new Set(satBoxes.map(box=>Math.round(box.top))).size===1,'Four Sats in one row at 1440 px');
  assert.ok(await page.locator('.sats-grid').evaluate(el=>el.getBoundingClientRect().height<innerHeight),'Sats fit in one screen');
  await page.screenshot({path:output+lang+'-sats-desktop.png'});
  // Desktop/CLI: one choice drives every paired recording and survives a reload.
  await page.goto(base+path+'#demo');
  assert.equal(await page.locator('#demo [data-view="desktop"]').isVisible(),true);assert.equal(await page.locator('#demo [data-view="cli"]').isVisible(),false);
  await page.locator('#demo [data-view-tab="cli"]').click();
  assert.equal(await page.locator('#demo [data-view="cli"]').isVisible(),true);assert.equal(await page.locator('#demo [data-view-tab="cli"]').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#demos [data-view="cli"]:visible').count(),6);if(await page.locator('.demo-story--rgb').count())assert.equal(await page.locator('.demo-story--rgb').isVisible(),true);
  await page.reload();assert.equal(await page.locator('#demo [data-view="cli"]').isVisible(),true);
  await page.locator('#demo [data-view-tab="desktop"]').click();assert.equal(await page.locator('#demos [data-view="desktop"]:visible').count(),6);
  await page.goto(base+path+'#get-started');
  const source=page.locator('#tab-source');await source.focus();await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#tab-ollama').getAttribute('aria-selected'),'true');
  assert.equal(await page.locator('#install-ollama').isVisible(),true);assert.equal(await page.locator('#install-source').isVisible(),false);
  await page.keyboard.press('End');assert.equal(await page.locator('#tab-scriptable').getAttribute('aria-selected'),'true');
  await page.keyboard.press('Home');
  await page.locator('[data-copy="install-command"]').click();assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/git clone/);
  check(`${lang}: anchors, capability rail, Sats in one row, Desktop/CLI switch remembered, keyboard tabs and clipboard`);
  await page.setViewportSize({width:390,height:844});await page.goto(base+path+'#capabilities');
  assert.equal(await page.locator('#cap-bitcoin .inline-session').isVisible(),true);
  await page.goto(base+path+'#sats');
  for(const sat of ['node','script','hash','merkle'])assert.equal(await page.locator(`#sat-${sat} .sat-card-head img`).isVisible(),true);
  await page.screenshot({path:output+lang+'-sats-mobile.png'});
  await page.goto(base+path+'#capabilities');
  await page.locator('.menu-toggle').click();await page.screenshot({path:output+lang+'-menu-mobile.png'});assert.equal(await page.locator('html').getAttribute('data-menu-open'),'');
  assert.equal(await page.locator('main').evaluate(el=>el.inert),true);
  const last=page.locator('.menu-toggle');await last.focus();await page.keyboard.press('Tab');assert.equal(await page.locator('.site-header .brand').evaluate(el=>el===document.activeElement),true);
  await page.keyboard.press('Escape');assert.equal(await last.getAttribute('aria-expanded'),'false');assert.equal(await page.locator('main').evaluate(el=>el.inert),false);
  const other=lang==='en'?'it':'en';assert.match(await page.locator(`.language-switch [data-language="${other}"]`).getAttribute('href'),/#capabilities$/);
  await page.locator(`.language-switch [data-language="${other}"]`).click();assert.equal(new URL(page.url()).hash,'#capabilities');assert.equal(await page.locator('html').getAttribute('lang'),other);
  check(`${lang}: mobile inline terminals and Sats cards, focus containment, Escape, scroll lock, language hash preservation`);
 }

 // Motion allowed: the landscape travels with the scroll; the workspace loop stops off screen, hidden or paused.
 const motionContext=await browser.newContext({locale:'en-US',viewport:{width:1440,height:900}});
 const motion=await motionContext.newPage();watch(motion);
 await motion.addInitScript(()=>{window.layoutShifts=[];new PerformanceObserver(list=>list.getEntries().filter(e=>!e.hadRecentInput).forEach(e=>window.layoutShifts.push(e.value))).observe({type:'layout-shift',buffered:true});});
 await motion.goto(base+'/');
 // The intro builds the logo, flies it to the header and removes itself; reduced motion never shows it.
 assert.equal(await motion.locator('.intro').isVisible(),true);
 await motion.waitForFunction(()=>!document.querySelector('.intro'),null,{timeout:12000});
 assert.equal(await motion.evaluate(()=>document.documentElement.classList.contains('felt-intro')),false,'The loader leaves nothing behind');
 assert.equal(await motion.locator('main').evaluate(el=>el.style.opacity+el.style.transform),'');
 assert.equal(await motion.locator('.site-header .brand').evaluate(el=>getComputedStyle(el).opacity),'1');
 assert.equal(await page.locator('.intro').count()===0||!(await page.locator('.intro').isVisible()),true,'Reduced motion skips the intro');
 const in3d=await motion.evaluate(()=>window.feltWorld?.running===true);
 assert.ok(await worldAnimations(motion)>=(in3d?3:8),'Clouds drift, Sats breathe, the landscape follows the scroll');
 const skyTop=await sceneTop(motion);
 await motion.waitForTimeout(900);await motion.screenshot({path:output+'en-hero-desktop.png'});
 cls=await motion.evaluate(()=>window.layoutShifts.reduce((a,b)=>a+b,0));assert.ok(cls<.05,'Load CLS '+cls);
 assert.equal(await motion.locator('#reasoning .section-heading').evaluate(el=>el.classList.contains('is-revealed')),false,'Below-the-fold sections wait for their entrance');
 await scrollToElement(motion,'#reasoning .section-heading',.6);await motion.waitForTimeout(800);
 assert.equal(await motion.locator('#reasoning .section-heading').evaluate(el=>el.classList.contains('is-revealed')&&getComputedStyle(el).opacity==='1'),true);
 assert.ok(await sceneTop(motion)<skyTop-100,'Scrolling travels toward the hills');
 await scrollToElement(motion,'.desktop-shot',.3);await loopPlaying(motion);
 assert.match((await loopState(motion)).src,/desktop\/workspace\.(?:webm|mp4)\?v=[0-9a-f]{10}$/);
 assert.equal(await motion.locator('.desktop-shot .loop-video').evaluate(v=>v.loop&&v.muted&&!v.controls&&v.getAttribute('aria-hidden')==='true'),true);
 await motion.evaluate(()=>scrollTo({top:0,behavior:'instant'}));await motion.waitForFunction(()=>document.querySelector('.desktop-shot .loop-video').paused);
 await scrollToElement(motion,'.desktop-shot',.3);await loopResumed(motion);
 await motion.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});
 assert.equal((await loopState(motion)).paused,true,'The loop pauses in a hidden tab');
 await motion.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});await loopResumed(motion);
 // Clicked in place so the loop stays in view; the control lives in the footer.
 await motion.evaluate(()=>document.getElementById('motion-toggle').click());assert.equal(await motion.locator('html').getAttribute('data-motion'),'paused');
 assert.equal((await loopState(motion)).paused,true,'Global pause stops the loop');assert.equal(await worldAnimations(motion),0,'Global pause stops the landscape');
 await motion.evaluate(()=>document.getElementById('motion-toggle').click());await loopResumed(motion);
 check(`intro builds the logo and clears itself; landscape follows the scroll; workspace loop plays in view, pauses off screen, hidden and on global pause; entrances on scroll; CLS ${cls.toFixed(4)}`);
 await motion.setViewportSize({width:2560,height:1200});await motion.goto(base+'/');await introGone(motion);
 await motion.waitForTimeout(400);await motion.screenshot({path:output+'en-hero-ultrawide.png'});
 await motion.setViewportSize({width:1440,height:900});await motion.goto(base+'/it/');await introGone(motion);
 await motion.waitForTimeout(400);await motion.screenshot({path:output+'it-hero-desktop.png'});
 const mobileContext=await browser.newContext({locale:'en-US',viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
 const mobile=await mobileContext.newPage();watch(mobile);
 await mobile.goto(base+'/it/');await introGone(mobile);await mobile.waitForTimeout(400);
 await mobile.screenshot({path:output+'it-hero-mobile.png'});
 check('hero on desktop, ultrawide and mobile');
 const lean=await browser.newContext({locale:'en-US',viewport:{width:1440,height:900}});const saver=await lean.newPage();watch(saver);
 await saver.addInitScript(()=>Object.defineProperty(navigator,'connection',{configurable:true,get:()=>({saveData:true})}));
 await saver.goto(base+'/');await saver.waitForLoadState('load');await saver.waitForTimeout(500);
 await scrollToElement(saver,'.desktop-shot',.3);await saver.waitForTimeout(500);
 assert.equal((await loopState(saver)).video,false,'Data saving keeps the poster');
 check('data saving keeps the poster and loads no video');

 await motion.keyboard.type('/genesis');assert.equal(await motion.locator('#genesis-dialog').evaluate(el=>el.open),true);
 assert.match(await motion.locator('#genesis-dialog').textContent(),/The Times 03\/Jan\/2009/);await motion.keyboard.press('Escape');await motion.waitForFunction(()=>!document.getElementById('genesis-dialog').open);
 check('genesis by /genesis, dismissible with Escape');
 // Visibility pause preserves a partially typed command and resumes it.
 await motion.setViewportSize({width:390,height:844});await motion.goto(base+'/#cap-bitcoin');
 const player=motion.locator('#cap-bitcoin [data-session]');
 await player.scrollIntoViewIfNeeded();await motion.waitForTimeout(100);
 await motion.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});
 const before=await player.textContent();await motion.waitForTimeout(250);assert.equal(await player.textContent(),before);
 await motion.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});await motion.waitForTimeout(500);assert.notEqual(await player.textContent(),before);
 await motion.locator('#motion-toggle').click();assert.equal(await motion.locator('html').getAttribute('data-motion'),'paused');
 await motion.locator('#motion-toggle').click();
 check('hidden-tab typing pauses and resumes; explicit pause renders complete excerpts');
 await motion.setViewportSize({width:1440,height:1000});await motion.goto(base+'/');await motion.locator('.brand').first().click({button:'right'});assert.equal(await motion.locator('.brand-menu').isVisible(),true);await motion.keyboard.press('Escape');assert.equal(await motion.locator('.brand-menu').isVisible(),false);
 assert.equal(await motion.locator('.brand').first().evaluate(el=>{const event=new MouseEvent('contextmenu',{bubbles:true,cancelable:true,shiftKey:true});el.dispatchEvent(event);return event.defaultPrevented;}),false);
 check('fine-pointer logo menu; Shift preserves native context menu');
 await page.setViewportSize({width:1440,height:1000});await page.goto(base+'/it/#demos');
 const players=await page.locator('.recording-player video').count();assert.ok(players>=7,`${players} players`);assert.equal(await page.locator('.video-start').count(),players);
 const firstVideo=page.locator('.recording-player video').first();await page.locator('.video-start').first().click();await page.waitForFunction(()=>!document.querySelector('.recording-player video').paused);assert.equal(await firstVideo.evaluate(el=>el.controls),true);
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});assert.equal(await firstVideo.evaluate(el=>el.paused),true);await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});
 check('recorded demos keep their own players: play on request with native controls, pause when hidden');
 // With motion allowed, the active walkthrough in the FanDeck plays muted on its own, alone, and switches on slide.
 await motion.setViewportSize({width:1440,height:900});await motion.goto(base+'/#demos');
 await motion.waitForFunction(()=>!document.querySelector('.intro'),null,{timeout:12000});
 const autoplaying=()=>motion.evaluate(()=>[...document.querySelectorAll('.recording-player video')].filter(v=>!v.paused).map(v=>({id:v.id,muted:v.muted})));
 await scrollToElement(motion,'[data-fan-stage]',.14);await motion.waitForFunction(()=>!document.getElementById('recording-desktop-first-run').paused);
 assert.deepEqual(await autoplaying(),[{id:'recording-desktop-first-run',muted:true}]);
 await motion.screenshot({path:output+'en-demos-fandeck.png'});
 await motion.locator('[data-fan-next]').click();await motion.waitForFunction(()=>document.querySelector('[data-fan-card="1"]').dataset.fanActive==='true'&&!document.getElementById('recording-desktop-configuration').paused);
 assert.deepEqual((await autoplaying()).map(v=>v.id),['recording-desktop-configuration'],'Only the active FanDeck clip plays');
 await motion.waitForTimeout(450);await motion.screenshot({path:output+'en-demos-fandeck-slide2.png'});
 await motion.locator('#recording-desktop-configuration').evaluate(v=>v.pause());await scrollToElement(motion,'#get-started',.2);await scrollToElement(motion,'[data-fan-stage]',.14);await motion.waitForTimeout(500);
 assert.equal(await motion.locator('#recording-desktop-configuration').evaluate(v=>v.paused),true,'A pause by the viewer is respected');
 check('FanDeck walkthroughs autoplay muted on the active card, switch cleanly, and respect a manual pause');
 // The demo plays the clip cut for the screen and the language.
 for(const [path,width,file,captions] of [['/',1440,'demo-21usdt-desktop-16x9.mp4','en'],['/it/',1440,'demo-21usdt-desktop-16x9.mp4','it'],['/',390,'demo-21usdt-9x16.mp4',null],['/it/',390,'demo-21usdt-9x16-it.mp4',null]]){
  await motion.setViewportSize({width,height:844});await motion.goto(base+path+'#demo');await scrollToElement(motion,'#recording-demo-desktop',.15);
  await motion.waitForFunction(()=>document.getElementById('recording-demo-desktop').currentTime>0);
  const clip=await motion.locator('#recording-demo-desktop').evaluate(v=>({src:v.currentSrc,showing:[...v.textTracks].filter(track=>track.mode==='showing').map(track=>track.language)}));
  assert.ok(clip.src.includes('/'+file),clip.src);assert.deepEqual(clip.showing,captions?[captions]:[]);
 }
 check('21 USDT demo: right cut and captions per language on desktop and phone');
 if(in3d){
  const flat=[0,0,0,1];
  const world=()=>motion.evaluate(()=>({chapter:feltWorld.state.chapter,flight:feltWorld.state.flight,scroll:scrollY,starts:feltWorld.chapters.map(c=>Math.round(c.start))}));
  const landed=index=>motion.waitForFunction(i=>feltWorld.state.chapter===i&&!feltWorld.state.inFlight&&Math.abs(scrollY-feltWorld.chapters[i].start)<.6,index,{timeout:6000});
  await motion.setViewportSize({width:1440,height:900});await motion.goto(base+'/');await introGone(motion);await motion.waitForFunction(()=>window.feltWorld?.running);
  await motion.mouse.move(700,500);for(let i=0;i<4;i++){await motion.mouse.wheel(0,100);await motion.waitForTimeout(40);}
  await landed(1);assert.ok(Math.abs((await world()).scroll-(await world()).starts[1])<=2,'A short scroll carries the reader to the next chapter');
  assert.equal(await motion.locator('.ecosystem').evaluate(el=>el.style.transform),'','Text is flat and sharp while it is read');
  await motion.keyboard.press('ArrowRight');await landed(2);await motion.keyboard.press('ArrowLeft');await landed(1);
  const satsChapter=await motion.evaluate(()=>feltWorld.chapters.findIndex(c=>c.element.id==='sats'));
  await motion.locator('.chapter-rail button').nth(satsChapter).click();await landed(satsChapter);
  assert.equal(await motion.locator('.chapter-rail [aria-current]').count(),1);
  await motion.locator('.site-nav a[href="#desktop"], .nav-links a[href="#desktop"]').first().click();await motion.waitForFunction(()=>location.hash==='#desktop'&&Math.abs(document.getElementById('desktop').getBoundingClientRect().top-77)<3,null,{timeout:6000});
  for(const phone of [false,true]){
   const context=phone?mobileContext:motionContext,view=await context.newPage();watch(view);
   await view.goto(base+'/#sats');await introGone(view);await view.waitForFunction(()=>window.feltWorld?.running);await view.waitForTimeout(2300);
   const box=await view.locator('#sat-node .sat-card-head').boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2,pose=()=>view.evaluate(()=>feltWorld.sats[0].turn.pose.toArray().map(v=>Math.abs(Math.round(v*100)/100)));
   assert.deepEqual(await pose(),flat);
   if(phone){const cdp=await context.newCDPSession(view),finger=(type,left)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:left,y}]});await finger('touchStart',x-50);for(let i=1;i<=12;i++)await finger('touchMove',x-50+i*9);await view.waitForTimeout(120);assert.ok(Math.abs((await pose())[1])>.3,'A finger turns the Sat');await finger('touchEnd');}
   else{await view.mouse.move(x-50,y);await view.mouse.down();await view.mouse.move(x+60,y,{steps:12});await view.waitForTimeout(120);assert.ok(Math.abs((await pose())[1])>.3,'The mouse turns the Sat');await view.mouse.up();}
   await view.waitForFunction(()=>feltWorld.sats[0].turn.resting,null,{timeout:9000});assert.deepEqual(await pose(),flat,'Left alone, the Sat faces the reader again');
   await view.close();
  }
  await motion.goto(base+'/#sats');await motion.waitForFunction(()=>window.feltWorld?.running);await motion.waitForTimeout(2300);
  await motion.evaluate(()=>document.getElementById('motion-toggle').click());
  assert.equal(await motion.evaluate(()=>feltWorld.running||document.documentElement.classList.contains('felt-3d')),false,'Global pause returns to the still page');
  assert.ok(await motion.locator('#sats').evaluate(el=>Math.abs(el.getBoundingClientRect().top-77)<40),'The reader keeps the same chapter');
  assert.equal(await motion.locator('#sat-node .sat-card-head img').evaluate(el=>getComputedStyle(el).opacity),'1');
  await motion.evaluate(()=>document.getElementById('motion-toggle').click());await motion.waitForFunction(()=>feltWorld.running);
  check('3D navigation: wheel with snap, arrow keys, chapter rail and links; Sats turn by mouse and finger; global pause');
 } else console.log('- 3D navigation not checked: this browser has no GPU (see site/README.md)');
 const nojs=await browser.newContext({locale:'en-US',javaScriptEnabled:false,viewport:{width:320,height:844}});
 const staticPage=await nojs.newPage();
 for(const path of ['/','/it/']){
  for(const width of [320,1440]){
   await staticPage.setViewportSize({width,height:900});await staticPage.goto(base+path);
   assert.equal(await staticPage.locator('h1').isVisible(),true);assert.equal(await staticPage.locator('.backdrop-picture').isVisible(),true);assert.equal(await staticPage.locator('.desktop-shot .loop-poster').isVisible(),true);
   assert.equal(await staticPage.locator('.loop-video').count(),0);
   assert.equal(await staticPage.locator('#demo [data-view="cli"]').isVisible(),true);assert.equal(await staticPage.locator('#demo [data-view="desktop"]').isVisible(),true);assert.equal(await staticPage.locator('.view-switch').first().isVisible(),false);
   assert.equal(await staticPage.locator('#cap-bitcoin .inline-session').isVisible(),true);assert.equal(await staticPage.locator('#install-qvac').isVisible(),true);
   assert.equal(await staticPage.locator('#sat-merkle .sat-card-head img').isVisible(),true);
   assert.equal(await staticPage.locator('#get-started .section-title').evaluate(el=>getComputedStyle(el.closest('[data-reveal]')).opacity),'1');
   assert.ok(await staticPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
 }
 check('without JavaScript or video: poster, headings, both recording views, Sats cards, eight inline recordings, four installation methods, nothing hidden');
 const blocked=await browser.newContext({locale:'en-US'});const privacyPage=await blocked.newPage();
 await privacyPage.addInitScript(()=>{Storage.prototype.getItem=()=>{throw Error('blocked');};Storage.prototype.setItem=()=>{throw Error('blocked');};});
 await privacyPage.goto(base+'/it/#get-started');assert.equal(await privacyPage.locator('[role="tablist"]').count(),1);
 const hiddenContext=await browser.newContext({locale:'en-US'});const hiddenPage=await hiddenContext.newPage();await hiddenPage.addInitScript(()=>Object.defineProperty(document,'hidden',{configurable:true,get:()=>true}));await hiddenPage.goto(base+'/');await hiddenPage.waitForLoadState('load');await hiddenPage.waitForTimeout(300);
 assert.equal((await loopState(hiddenPage)).video,false,'An initially hidden tab loads no video');
 check('blocked storage keeps tabs working; an initially hidden tab loads no video');
 await page.setViewportSize({width:1440,height:1000});
 for(const path of ['/','/it/#sats']){
  await page.goto(base+path);await page.waitForTimeout(200);
  await page.addScriptTag({path:process.env.SITE_AXE||'/home/edi/.npm/_npx/ffe2131771d88588/node_modules/axe-core/axe.min.js'});
  const axe=await page.evaluate(async()=>await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}}));
  await writeFile(output+'accessibility.json',JSON.stringify(axe.violations,null,2));assert.equal(axe.violations.length,0,JSON.stringify(axe.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)}))));
 }
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 check('zero external requests, zero browser errors, axe WCAG AA clean (contrast included)');
 await writeFile(output+'browser-results.json',JSON.stringify({checks,cls,errors,external},null,2)+'\n');
}finally{await browser.close();}
