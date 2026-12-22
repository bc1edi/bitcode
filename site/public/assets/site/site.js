/* Original motion implementation. No runtime dependencies or network requests to other origins. */
(() => {
  'use strict';
  const root = document.documentElement;
  const data = JSON.parse(document.getElementById('site-data').textContent);
  const t = data.ui;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const desktop = matchMedia('(min-width: 1024px)');
  const compact = matchMedia('(max-width: 800px)');
  const saveData = navigator.connection?.saveData === true;
  const readPreference = (storage, key) => { try { return window[storage].getItem(key); } catch { return null; } };
  const savePreference = (storage, key, value) => { try { window[storage].setItem(key, value); } catch { /* Privacy mode keeps the default. */ } };
  let paused = reduced.matches || readPreference('localStorage', 'bitcode-motion') === 'paused';
  let activeStory = 'bitcoin';
  let frame = 0;
  const players = [];
  root.classList.add('js');
  if (paused) root.dataset.motion = 'paused';

  // Once the wordmark has dropped in, the intro lockup flies onto the header logo while the canvas clears.
  // Without JavaScript the CSS alone fades the intro out a little later.
  const intro=document.querySelector('.intro');
  if(intro&&paused)intro.remove();
  else if(intro&&getComputedStyle(intro).display!=='none'){
    const lockup=intro.querySelector('.intro-lockup'),brand=document.querySelector('.site-header .brand');
    const lastLetter=[...intro.querySelectorAll('.intro-letter')].at(-1);
    const fly=()=>{
      const from=lockup.getBoundingClientRect(),to=brand.querySelector('.brand-logo').getBoundingClientRect();
      const scale=to.height/from.height;
      intro.getAnimations().forEach(animation=>animation.cancel());
      brand.getAnimations().forEach(animation=>animation.cancel());
      brand.style.opacity='0';
      const ease='cubic-bezier(.3,0,.15,1)';
      lockup.animate([{transform:'none'},{transform:`translate(${to.left-from.left}px,${to.top-from.top}px) scale(${scale})`}],{duration:460,easing:ease,fill:'forwards'});
      intro.animate([{backgroundColor:getComputedStyle(intro).backgroundColor},{backgroundColor:'transparent'}],{duration:340,delay:140,easing:'ease',fill:'forwards'})
        .finished.then(()=>{brand.style.opacity='';intro.remove();});
    };
    lastLetter.addEventListener('animationend',()=>setTimeout(fly,140),{once:true});
  }

  // A player retains the exact character/line position across visibility changes.
  // Screen readers receive the complete static excerpt, never partial typing.
  class SessionPlayer {
    constructor(element) {
      this.element = element;
      this.lines = data.sessions[element.dataset.session].lines;
      this.line = 0; this.character = 0; this.timer = 0; this.row = null;
      this.started = false; this.finished = false; this.visible = false;
    }
    allowed() {
      const mode = this.element.dataset.player;
      return !paused && !document.hidden && this.visible &&
        (mode === 'hero' ? true : this.element.dataset.session === activeStory);
    }
    update() {
      clearTimeout(this.timer);
      if (!this.allowed() || this.finished) return;
      if (!this.started) { this.element.replaceChildren(); this.started = true; }
      this.tick();
    }
    tick() {
      if (!this.allowed()) return;
      if (this.line >= this.lines.length) { this.finished = true; return; }
      const source = this.lines[this.line];
      if (!this.row) {
        this.row = document.createElement('div');
        this.row.className = 'hero-cli-line' + (source.className ? ' hero-cli-line--' + source.className : '');
        this.element.appendChild(this.row);
      }
      if (source.type && this.character < source.text.length) {
        this.character += 1;
        this.row.textContent = source.text.slice(0, this.character);
        const cursor = document.createElement('span'); cursor.className = 'hero-cli-cursor'; this.row.appendChild(cursor);
        this.timer = setTimeout(() => this.tick(), 22);
      } else {
        this.row.textContent = source.text || '\u00a0';
        this.line += 1; this.character = 0; this.row = null;
        this.timer = setTimeout(() => this.tick(), source.wait || 200);
      }
    }
    finish() {
      clearTimeout(this.timer);
      this.element.replaceChildren(...this.lines.map(source => {
        const row = document.createElement('div'); row.className = 'hero-cli-line'; row.textContent = source.text || '\u00a0'; return row;
      }));
      this.started = true; this.finished = true;
    }
  }
  document.querySelectorAll('[data-session]').forEach(element => players.push(new SessionPlayer(element)));
  const refreshPlayers = () => players.forEach(player => player.update());

  const cards = [...document.querySelectorAll('[data-story]')];
  const capDeck = document.querySelector('[data-cap-deck]');
  const capSlider = capDeck?.querySelector('[data-cap-slider]');
  const capControls = capDeck?.querySelector('[data-cap-controls]');
  const capPills = [...(capDeck?.querySelectorAll('[data-cap-pill]') || [])];
  const navLinks = [...document.querySelectorAll('.nav-link[href^="#"]')];
  const navSections = navLinks.map(link => document.querySelector(link.hash));
  const tabs = [...document.querySelectorAll('[data-install-tab]')];
  let selectedTab = tabs[0];
  const tabList = document.querySelector('.install-tabs');
  const clamp = value => Math.max(0, Math.min(1,value));

  function setActiveStory(id) {
    if (!id) return;
    const changed = id !== activeStory;
    activeStory = id;
    cards.forEach(card => card.classList.toggle('is-active', card.dataset.story === activeStory));
    capPills.forEach(pill => pill.setAttribute('aria-pressed', String(pill.dataset.capPill === activeStory)));
    if (changed) refreshPlayers();
  }
  function slideToStory(id, behavior = 'smooth') {
    const card = cards.find(c => c.dataset.story === id);
    if (!card || !capSlider) return;
    setActiveStory(id);
    capSlider.scrollTo({ left: Math.max(0, card.offsetLeft - capSlider.offsetLeft), behavior: paused ? 'instant' : behavior });
  }
  if (capDeck && capSlider) {
    if (capControls) capControls.hidden = false;
    let scrollTimer = 0;
    const syncNearestCard = () => {
      const left = capSlider.scrollLeft + capSlider.offsetLeft;
      let best = cards[0], bestDist = Infinity;
      cards.forEach(card => { const d = Math.abs(card.offsetLeft - left); if (d < bestDist) { bestDist = d; best = card; } });
      if (best) setActiveStory(best.dataset.story);
    };
    capSlider.addEventListener('scroll', () => { clearTimeout(scrollTimer); scrollTimer = setTimeout(syncNearestCard, 80); }, { passive: true });
    capPills.forEach(pill => pill.addEventListener('click', () => slideToStory(pill.dataset.capPill)));
    capDeck.querySelector('[data-cap-prev]')?.addEventListener('click', () => {
      const idx = cards.findIndex(c => c.dataset.story === activeStory);
      slideToStory(cards[(idx - 1 + cards.length) % cards.length].dataset.story);
    });
    capDeck.querySelector('[data-cap-next]')?.addEventListener('click', () => {
      const idx = cards.findIndex(c => c.dataset.story === activeStory);
      slideToStory(cards[(idx + 1) % cards.length].dataset.story);
    });
    cards.forEach(card => card.addEventListener('click', event => {
      if (card.dataset.story !== activeStory && !event.target.closest('a,button')) slideToStory(card.dataset.story);
    }));
    capSlider.addEventListener('keydown', e => {
      if (e.target.closest('a,button')) return;
      const idx = cards.findIndex(c => c.dataset.story === activeStory);
      if (e.key === 'ArrowRight') { e.preventDefault(); slideToStory(cards[Math.min(cards.length - 1, idx + 1)].dataset.story); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); slideToStory(cards[Math.max(0, idx - 1)].dataset.story); }
    });
    // Pointer drag on fine pointers for desktop horizontal swiping.
    let capDrag = null;
    capSlider.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('a,button')) return;
      capDrag = { id: e.pointerId, x: e.clientX, left: capSlider.scrollLeft, moved: false };
    });
    capSlider.addEventListener('pointermove', e => {
      if (!capDrag || e.pointerId !== capDrag.id) return;
      const dx = e.clientX - capDrag.x;
      if (!capDrag.moved && Math.abs(dx) > 6) {
        capDrag.moved = true;
        capSlider.dataset.dragging = 'true';
        try { capSlider.setPointerCapture(e.pointerId); } catch {}
      }
      if (capDrag.moved) capSlider.scrollLeft = capDrag.left - dx;
    });
    const endCapDrag = e => {
      if (!capDrag || e.pointerId !== capDrag.id) return;
      const moved = capDrag.moved;
      capDrag = null;
      delete capSlider.dataset.dragging;
      if (moved) syncNearestCard();
    };
    capSlider.addEventListener('pointerup', endCapDrag);
    capSlider.addEventListener('pointercancel', endCapDrag);
    // Protocol stack links (#cap-bitcoin, #cap-rgb, etc.) scroll to the deck and slide to that card.
    document.querySelectorAll('a[href^="#cap-"]').forEach(link => link.addEventListener('click', event => {
      const id = link.hash.replace('#cap-', '');
      if (!cards.some(c => c.dataset.story === id)) return;
      event.preventDefault();
      const deck = document.getElementById('capabilities');
      if (window.feltWorld?.running) window.feltWorld.travelTo(deck);
      else deck.scrollIntoView({ behavior: paused ? 'instant' : 'smooth', block: 'start' });
      slideToStory(id);
      history.replaceState(null, '', '#cap-' + id);
    }));
    if (location.hash.startsWith('#cap-')) {
      const id = location.hash.replace('#cap-', '');
      if (cards.some(c => c.dataset.story === id)) requestAnimationFrame(() => slideToStory(id, 'instant'));
    }
    setActiveStory(activeStory);
  }

  // A deep link (#section) jumps before the carousels and the
  // 3D layers have settled, so it lands in the wrong place. Re-apply it a few
  // times while layout settles, unless the reader has already scrolled.
  let stopSettling = () => {};
  function settleHashAnchor() {
    stopSettling();
    const id = decodeURIComponent(location.hash.slice(1));
    const target = id && !id.startsWith('cap-') && document.getElementById(id);
    if (!target) return;
    let touched = false;
    const stop = () => { touched = true; };
    stopSettling = stop;
    const events = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
    events.forEach(type => addEventListener(type, stop, { passive: true, once: true }));
    const align = () => { if (!touched) target.scrollIntoView({ block: 'start', behavior: 'instant' }); };
    requestAnimationFrame(align);
    [350, 900, 1800].forEach(delay => setTimeout(align, delay));
    document.fonts.ready.then(align);
    addEventListener('load', align, { once: true });
    setTimeout(() => events.forEach(type => removeEventListener(type, stop)), 2500);
  }
  settleHashAnchor();
  addEventListener('hashchange', settleHashAnchor);

  // Phone rails: each multi-card group swipes sideways inside its own section.
  // Native overflow scroll does the work; this adds the dots and a keyboard stop
  // for rails that have nothing focusable inside.
  const phoneRails = matchMedia('(max-width: 699px)');
  const focusableInside = 'a[href], button, input, select, textarea, [tabindex]';
  const rails = [...document.querySelectorAll('[data-rail]')].map(rail => {
    const items = [...rail.children];
    const dots = document.createElement('div');
    dots.className = 'rail-dots'; dots.setAttribute('aria-hidden', 'true');
    dots.append(...items.map(() => document.createElement('i')));
    rail.after(dots);
    const label = rail.getAttribute('aria-label') || rail.closest('section')?.querySelector('h2')?.textContent.trim() || '';
    return { rail, items, dots: [...dots.children], label, needsStop: !rail.querySelector(focusableInside), isList: /^(OL|UL)$/.test(rail.tagName), index: -1 };
  });
  function syncRail(entry) {
    const { rail, items } = entry;
    const max = rail.scrollWidth - rail.clientWidth;
    const step = items.length > 1 ? items[1].offsetLeft - items[0].offsetLeft : 1;
    const index = max <= 0 ? 0 : rail.scrollLeft >= max - 2 ? items.length - 1 : Math.round(rail.scrollLeft / step);
    if (index === entry.index) return;
    entry.index = index;
    entry.dots.forEach((dot, i) => dot.toggleAttribute('data-on', i === index));
  }
  function setupRails() {
    rails.forEach(entry => {
      if (entry.needsStop) {
        if (phoneRails.matches) {
          entry.rail.tabIndex = 0;
          if (!entry.isList) { entry.rail.setAttribute('role', 'region'); entry.rail.setAttribute('aria-label', entry.label); }
        } else {
          entry.rail.removeAttribute('tabindex');
          if (!entry.isList) { entry.rail.removeAttribute('role'); entry.rail.removeAttribute('aria-label'); }
        }
      }
      entry.index = -1; syncRail(entry);
    });
  }
  rails.forEach(entry => {
    let pending = 0;
    entry.rail.addEventListener('scroll', () => { if (!pending) pending = requestAnimationFrame(() => { pending = 0; syncRail(entry); }); }, { passive: true });
    entry.rail.addEventListener('focusin', event => {
      const item = entry.items.find(candidate => candidate.contains(event.target));
      if (item && phoneRails.matches) item.scrollIntoView({ block: 'nearest', inline: 'start', behavior: paused ? 'instant' : 'smooth' });
    });
  });
  phoneRails.addEventListener('change', setupRails);
  setupRails();

  // One scroll listener and one resize listener feed one RAF. Read geometry first.
  // Scroll/resize style writes are exclusively CSS custom properties.
  function updateFrame() {
    frame = 0;
    const vh = innerHeight;
    const navTops = navSections.map(el => el.getBoundingClientRect().top);
    const tabRect = selectedTab.getBoundingClientRect();
    const listRect = tabList.getBoundingClientRect();
    root.toggleAttribute('data-scrolled', scrollY > 8);
    tabList.style.setProperty('--tab-x',Math.round(tabRect.left-listRect.left)+'px');
    tabList.style.setProperty('--tab-width',Math.round(tabRect.width)+'px');
    let activeNav = -1;
    navTops.forEach((top,i) => { if (top < vh * .45 && (activeNav < 0 || top > navTops[activeNav])) activeNav = i; });
    navLinks.forEach((link,i) => i === activeNav ? link.setAttribute('aria-current','location') : link.removeAttribute('aria-current'));
  }
  function queueFrame() { if (!frame) frame = requestAnimationFrame(updateFrame); }
  addEventListener('scroll', queueFrame, { passive: true });
  addEventListener('resize', queueFrame, { passive: true });
  if ('ResizeObserver' in window) new ResizeObserver(queueFrame).observe(tabList);
  document.fonts.ready.then(queueFrame);
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => { const p=players.find(p=>p.element===entry.target); if(p){p.visible=entry.isIntersecting;p.update();} });
    },{threshold:.18});
    players.forEach(player => observer.observe(player.element));
  } else players.forEach(player => player.finish());
  desktop.addEventListener('change', () => { closeMenu(); refreshPlayers(); queueFrame(); });

  // Entrances run once per element. Anything already scrolled past is shown at once.
  const reveals = [...document.querySelectorAll('[data-reveal]')];
  const revealAll = () => reveals.forEach(el => el.classList.add('is-revealed'));
  let revealObserver = null;
  if ('IntersectionObserver' in window && !paused) {
    root.classList.add('reveal');
    revealObserver = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting || entry.boundingClientRect.top < 0) { entry.target.classList.add('is-revealed'); revealObserver.unobserve(entry.target); }
    }), { rootMargin: '0px 0px -8% 0px' });
    reveals.forEach(el => revealObserver.observe(el));
  } else revealAll();

  // Decorative loops (hero, desktop workspace), separate from the recorded demo players.
  // Each video is created only after the page has loaded, never with reduced motion,
  // data saving or the global pause, and it stops when it leaves the viewport or the tab is hidden.
  let pageLoaded = document.readyState === 'complete';
  const loops = [...document.querySelectorAll('[data-loop-video]')].map(figure => ({ figure, video: null, visible: false }));
  const loopAllowed = loop => pageLoaded && !paused && !saveData && !document.hidden && loop.visible;
  function createLoopVideo(loop) {
    const base = compact.matches && loop.figure.dataset.srcMobile ? loop.figure.dataset.srcMobile : loop.figure.dataset.src;
    const video = document.createElement('video');
    video.className = 'loop-video';
    video.muted = true; video.loop = true; video.playsInline = true; video.preload = 'auto';
    video.disablePictureInPicture = true; video.tabIndex = -1;
    video.setAttribute('aria-hidden', 'true'); video.setAttribute('muted', ''); video.setAttribute('playsinline', '');
    video.poster = base + '.webp' + (loop.figure.dataset.v ? '?v=' + loop.figure.dataset.v : '');
    const formats = loop.figure.dataset.prefer === 'mp4'
      ? [['mp4', 'video/mp4'], ['webm', 'video/webm']]
      : [['webm', 'video/webm'], ['mp4', 'video/mp4']];
    formats.forEach(([extension, type]) => {
      const source = document.createElement('source'); source.src = base + '.' + extension + (loop.figure.dataset.v ? '?v=' + loop.figure.dataset.v : ''); source.type = type; video.appendChild(source);
    });
    video.addEventListener('playing', () => { loop.figure.dataset.video = 'playing'; });
    video.addEventListener('pause', () => { if (loop.figure.dataset.video === 'playing') loop.figure.dataset.video = 'paused'; });
    video.querySelector('source:last-child').addEventListener('error', () => removeLoopVideo(loop));
    loop.figure.appendChild(video);
    return video;
  }
  function removeLoopVideo(loop) {
    if (!loop.video) return;
    loop.video.pause(); loop.video.remove(); loop.video = null; delete loop.figure.dataset.video;
  }
  function updateLoop(loop) {
    if (!loopAllowed(loop)) { loop.video?.pause(); return; }
    loop.video ??= createLoopVideo(loop);
    loop.video.play().catch(() => { /* Autoplay refused: the poster stays. */ });
  }
  const updateLoops = () => loops.forEach(updateLoop);
  if ('IntersectionObserver' in window) {
    const loopObserver = new IntersectionObserver(entries => entries.forEach(entry => {
      const loop = loops.find(item => item.figure === entry.target); loop.visible = entry.isIntersecting; updateLoop(loop);
    }));
    loops.forEach(loop => loopObserver.observe(loop.figure));
  }
  if (!pageLoaded) addEventListener('load', () => { pageLoaded = true; updateLoops(); }, { once: true });
  compact.addEventListener('change', () => loops.forEach(loop => { removeLoopVideo(loop); updateLoop(loop); }));

  let onMotionChange=()=>{};
  function setMotion(value) {
    paused = value || reduced.matches;
    root.dataset.motion = paused ? 'paused' : 'playing';
    if(paused){players.forEach(p=>p.finish());revealAll();}
    motionToggle.textContent = paused ? t.motionResume : t.motionPause;
    motionToggle.setAttribute('aria-pressed',String(paused));
    refreshPlayers();updateLoops();onMotionChange();queueFrame();
  }
  const motionToggle=document.getElementById('motion-toggle');motionToggle.hidden=false;
  motionToggle.addEventListener('click',()=>{setMotion(!paused);savePreference('localStorage','bitcode-motion',paused?'paused':'playing');});
  reduced.addEventListener('change',()=>setMotion(reduced.matches||readPreference('localStorage','bitcode-motion')==='paused'));
  setMotion(paused);

  // Accessible tab enhancement. With no JS all four panels remain readable.
  tabList.setAttribute('role','tablist');
  const panels=[...document.querySelectorAll('[data-install-panel]')];
  panels.forEach(panel=>{panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby','tab-'+panel.id.replace('install-',''));panel.tabIndex=0;});
  function selectTab(tab,focus=false) {
    selectedTab=tab;
    tabs.forEach(item=>{const selected=item===tab;item.setAttribute('aria-selected',String(selected));item.tabIndex=selected?0:-1;});
    panels.forEach(panel=>{panel.hidden=panel.id!=='install-'+tab.dataset.installTab;});
    if(focus)tab.focus();queueFrame();
  }
  tabs.forEach((tab,i)=>{
    tab.setAttribute('role','tab');tab.setAttribute('aria-controls','install-'+tab.dataset.installTab);
    tab.addEventListener('click',event=>{event.preventDefault();selectTab(tab);});
    tab.addEventListener('keydown',event=>{
      const next=event.key==='ArrowRight'?(i+1)%tabs.length:event.key==='ArrowLeft'?(i+tabs.length-1)%tabs.length:event.key==='Home'?0:event.key==='End'?tabs.length-1:-1;
      if(next>=0){event.preventDefault();selectTab(tabs[next],true);}
      else if(event.key===' '){event.preventDefault();selectTab(tab);}
    });
  });
  selectTab(selectedTab);

  // Mobile sheet, focus containment, Escape, and scroll lock.
  const menu=document.getElementById('site-nav');
  const menuButton=document.querySelector('.menu-toggle');
  const inertTargets=[document.querySelector('main'),document.querySelector('footer'),document.querySelector('.site-preferences')];
  function closeMenu(returnFocus=false) {
    menu.classList.remove('is-open');root.removeAttribute('data-menu-open');
    menuButton.setAttribute('aria-expanded','false');menuButton.setAttribute('aria-label',t.openNav);
    inertTargets.forEach(el=>{el.inert=false;});
    if(returnFocus)menuButton.focus();
  }
  menuButton.addEventListener('click',()=>{
    if(menuButton.getAttribute('aria-expanded')==='true')return closeMenu(true);
    menu.classList.add('is-open');root.dataset.menuOpen='';menuButton.setAttribute('aria-expanded','true');menuButton.setAttribute('aria-label',t.closeNav);inertTargets.forEach(el=>{el.inert=true;});menu.querySelector('a').focus();
  });
  document.addEventListener('keydown',event=>{
    if(menuButton.getAttribute('aria-expanded')!=='true')return;
    if(event.key==='Escape'){event.preventDefault();closeMenu(true);}
    if(event.key==='Tab'){
      const focusable=[...document.querySelectorAll('.site-header a,.site-header button')].filter(el=>el.getClientRects().length);
      const first=focusable[0],last=focusable[focusable.length-1];
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
    }
  });
  document.querySelectorAll('.site-header a').forEach(link=>link.addEventListener('click',()=>closeMenu()));
  document.addEventListener('pointerdown',event=>{if(!event.target.closest('.site-header'))closeMenu();},{passive:true});

  // Preserve section hashes when switching to the other static language page.
  function languageLinks(){document.querySelectorAll('[data-language]').forEach(link=>{link.href=(link.dataset.language==='it'?'/it/':'/')+location.hash;if(link.dataset.language===data.lang&&link.closest('.language-switch'))link.setAttribute('aria-current','page');});}
  languageLinks();addEventListener('hashchange',languageLinks);addEventListener('chapterchange',languageLinks);
  const banner=document.querySelector('.language-banner');
  if(data.lang==='en'&&navigator.language.toLowerCase().startsWith('it')&&!readPreference('localStorage','bitcode-language-dismissed'))banner.hidden=false;
  banner.querySelector('button').addEventListener('click',()=>{banner.hidden=true;savePreference('localStorage','bitcode-language-dismissed','yes');});

  const status=document.getElementById('copy-status');let toastTimer;
  function announce(message){clearTimeout(toastTimer);status.textContent=message;toastTimer=setTimeout(()=>{status.textContent='';},4500);}
  const copyTimers=new WeakMap();
  document.querySelectorAll('[data-copy]').forEach(button=>{
    button.hidden=false;button.addEventListener('click',async()=>{
      const source=document.getElementById(button.dataset.copy);button.disabled=true;
      try{
        if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable');
        await navigator.clipboard.writeText(source.textContent);clearTimeout(copyTimers.get(button));
        button.dataset.copied='true';button.querySelector('use').setAttribute('href','#i-check');announce(t.copied);
        copyTimers.set(button,setTimeout(()=>{delete button.dataset.copied;button.querySelector('use').setAttribute('href','#i-copy');},2200));
      }catch{
        const range=document.createRange();range.selectNodeContents(source);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);announce(t.copyFail);
      }finally{button.disabled=false;}
    });
  });

  // Walkthroughs play muted on their own once half of one is in view (one at a time), and stop when it
  // leaves, when the tab is hidden or on the global pause; never with reduced motion or data saving.
  // A pause by the viewer is respected until they press play again. Native controls stay available.
  const videos=[...document.querySelectorAll('.recording-player video')];
  // The phone cut of the demo is a different edit: its own poster, caption timing and burned-in captions.
  if(matchMedia('(max-width: 700px)').matches)videos.filter(video=>video.dataset.phonePoster).forEach(video=>{
    video.width=1080;video.height=1920;video.poster=video.dataset.phonePoster;
    video.querySelectorAll('track').forEach(track=>{track.default=false;track.track.mode='disabled';track.src=track.dataset.phoneSrc;});
  });
  const autoplayAllowed=()=>!paused&&!saveData&&!document.hidden;
  const visibility=new Map();
  const userPaused=new WeakSet();
  let autoPausing=false;
  const autoPause=video=>{autoPausing=true;video.pause();autoPausing=false;};
  const liveRatio=el=>{
    const r=el.getBoundingClientRect();
    if(r.width<=0||r.height<=0)return 0;
    const vw=Math.max(0,Math.min(r.right,innerWidth)-Math.max(r.left,0));
    const vh=Math.max(0,Math.min(r.bottom,innerHeight)-Math.max(r.top,0));
    return (vw*vh)/(r.width*r.height);
  };
  function updateAutoplay(){
    const candidate=videos.filter(video=>{
      const fanCard=video.closest('[data-fan-card]');
      if(fanCard&&fanCard.dataset.fanActive!=='true')return false;
      const ratio=fanCard?Math.max(visibility.get(video)||0,liveRatio(video)):(visibility.get(video)||0);
      return ratio>=.5&&!userPaused.has(video)&&!video.ended&&video.getClientRects().length;
    }).sort((a,b)=>(visibility.get(b)||liveRatio(b))-(visibility.get(a)||liveRatio(a)))[0];
    videos.forEach(video=>{if(video!==candidate&&!video.paused&&video.muted)autoPause(video);});
    if(!candidate||!autoplayAllowed()||!candidate.paused&&!candidate.muted)return;
    if(videos.some(video=>!video.paused&&!video.muted))return;
    candidate.muted=true;candidate.controls=true;candidate.preload='auto';
    candidate.play().catch(()=>{});
  }
  videos.forEach(video=>{
    const message=video.parentElement.querySelector('.video-message');
    const start=document.createElement('button');start.type='button';start.className='video-start';
    start.setAttribute('aria-label',t.play+': '+video.getAttribute('aria-label'));
    const label=document.createElement('span');label.textContent='▶  '+t.play;start.appendChild(label);video.parentElement.appendChild(start);
    video.controls=false;
    const failed=()=>{message.textContent=t.videoFail;start.hidden=false;video.controls=true;};
    start.addEventListener('click',async()=>{userPaused.delete(video);video.muted=false;video.controls=true;try{await video.play();video.focus();}catch{failed();}});
    video.addEventListener('playing',()=>{start.hidden=true;message.textContent='';video.closest('[data-tilt]')?.setAttribute('data-playing','');});
    video.addEventListener('play',()=>{userPaused.delete(video);videos.forEach(other=>{if(other!==video&&!other.paused)autoPause(other);});});
    video.addEventListener('pause',()=>{if(!autoPausing&&!video.ended)userPaused.add(video);video.closest('[data-tilt]')?.removeAttribute('data-playing');});
    video.addEventListener('waiting',()=>{message.textContent=t.loading;});
    ['canplay','pause'].forEach(name=>video.addEventListener(name,()=>{message.textContent='';}));
    video.addEventListener('ended',()=>{start.hidden=false;label.textContent='↻  '+t.replay;message.textContent='';video.closest('[data-tilt]')?.removeAttribute('data-playing');});
    video.addEventListener('error',failed);video.querySelectorAll('source').forEach(source=>source.addEventListener('error',failed));
  });
  onMotionChange=()=>{if(paused)videos.forEach(video=>{if(!video.paused&&video.muted)autoPause(video);});else updateAutoplay();};
  if('IntersectionObserver' in window){
    // Metadata only as a clip approaches; the full file once it actually plays.
    const near=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting&&entry.target.preload==='none'){entry.target.preload='metadata';near.unobserve(entry.target);}}),{rootMargin:'300px 0px'});
    const half=new IntersectionObserver(entries=>{entries.forEach(entry=>visibility.set(entry.target,entry.intersectionRatio));updateAutoplay();},{threshold:[0,.25,.5,.75,1]});
    videos.forEach(video=>{near.observe(video);half.observe(video);});
  }

  // Video frames share the hero's lean: a few degrees toward a fine pointer, flat on touch screens.
  if(matchMedia('(pointer: fine)').matches)document.querySelectorAll('[data-tilt]').forEach(frame=>{
    frame.addEventListener('pointermove',event=>{
      if(paused)return;const r=frame.getBoundingClientRect();
      frame.style.setProperty('--lean-x',((event.clientX-r.left)/r.width-.5).toFixed(3));frame.style.setProperty('--lean-y',((event.clientY-r.top)/r.height-.5).toFixed(3));
    },{passive:true});
    frame.addEventListener('pointerleave',()=>{frame.style.setProperty('--lean-x','0');frame.style.setProperty('--lean-y','0');});
  });

  // Desktop/CLI recordings: one choice for the whole page, remembered in this browser.
  // Without JavaScript both views stay visible, each labelled.
  const views = [...document.querySelectorAll('[data-view]')];
  const viewButtons = [...document.querySelectorAll('[data-view-tab]')];
  let measureFanDeck = () => {};
  function showView(name) {
    views.forEach(view => { view.hidden = view.dataset.view !== name && !!view.closest('[data-views]')?.querySelector('[data-view-tab]'); });
    viewButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.viewTab === name)));
    views.filter(view => view.hidden).forEach(view => view.querySelectorAll('video').forEach(video => video.pause()));
    measureFanDeck();queueFrame();updateAutoplay();
  }
  document.querySelectorAll('.view-switch').forEach(group => { group.hidden = false; });
  viewButtons.forEach(button => button.addEventListener('click', () => { showView(button.dataset.viewTab); savePreference('localStorage', 'bitcode-view', button.dataset.viewTab); }));
  showView(readPreference('localStorage', 'bitcode-view') === 'cli' ? 'cli' : 'desktop');

  // Horizontal FanDeck carousel for recorded walkthroughs: drag, inertia, magnetic snap, horizontal wheel & keyboard.
  const fanDeck=document.querySelector('[data-fan-deck]');
  if(fanDeck){
    const fanStage=fanDeck.querySelector('[data-fan-stage]');
    const fanCards=[...fanDeck.querySelectorAll('[data-fan-card]')];
    const fanDots=[...fanDeck.querySelectorAll('[data-fan-dot]')];
    const fanControls=fanDeck.querySelector('[data-fan-controls]');
    const fanWingL=fanDeck.querySelector('[data-fan-wing="left"]');
    const fanWingR=fanDeck.querySelector('[data-fan-wing="right"]');
    const fanVeils=fanCards.map(c=>c.querySelector('[data-fan-veil]'));
    const fanRims=fanCards.map(c=>c.querySelector('[data-fan-rim]'));
    const count=fanCards.length;
    const wrapIdx=i=>((i%count)+count)%count;
    const shortestDelta=(from,to)=>{
      let d=wrapIdx(to)-wrapIdx(Math.round(from));
      if(d>count/2)d-=count;
      if(d<-count/2)d+=count;
      return d;
    };
    let pos=0,vel=0,targetPos=null,activeIdx=0,fanRaf=0,cardW=640,stageW=1200;
    const drag={active:false,pointerId:null,startX:0,startY:0,lastX:0,lastTime:0,axis:null,moved:false,clickedCard:null};

    if(fanControls)fanControls.hidden=false;

    const syncActive=idx=>{
      activeIdx=idx;
      fanCards.forEach((card,i)=>{
        const isActive=i===idx;
        card.dataset.fanActive=String(isActive);
        if(!isActive)card.querySelectorAll('video').forEach(v=>{if(!v.paused)autoPause(v);});
      });
      fanDots.forEach((dot,i)=>dot.setAttribute('aria-pressed',String(i===idx)));
      updateAutoplay();
    };

    const renderFan=()=>{
      const spread=Math.min(cardW*.54,Math.max(150,stageW*.29));
      for(let i=0;i<count;i++){
        const card=fanCards[i];
        let d=i-pos;
        while(d>count/2)d-=count;
        while(d<-count/2)d+=count;
        const absD=Math.abs(d);
        const x=d*spread;
        const y=absD*absD*10;
        const rot=5.5*d;
        const scale=Math.max(.64,1-.16*absD);
        const op=absD<=1?1:Math.max(0,1-(absD-1)/.82);
        card.style.transform=`translate3d(calc(-50% + ${x.toFixed(1)}px), calc(-50% + ${y.toFixed(1)}px), 0) rotate(${rot.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
        card.style.opacity=op.toFixed(3);
        card.style.zIndex=String(absD>=1.7?1:Math.round((4-absD)*10));
        if(fanVeils[i])fanVeils[i].style.opacity=Math.min(.38,absD*.32).toFixed(3);
        if(fanRims[i])fanRims[i].style.opacity=Math.max(0,1-2.5*absD).toFixed(3);
      }
      const wingX=1.78*spread;
      if(fanWingL){fanWingL.style.transform=`translate3d(calc(-50% - ${wingX.toFixed(1)}px), calc(-50% + 34px), 0) rotate(-10.5deg) scale(.69)`;fanWingL.style.opacity='.72';}
      if(fanWingR){fanWingR.style.transform=`translate3d(calc(-50% + ${wingX.toFixed(1)}px), calc(-50% + 34px), 0) rotate(10.5deg) scale(.69)`;fanWingR.style.opacity='.72';}
      const nearest=wrapIdx(Math.round(pos));
      if(nearest!==activeIdx)syncActive(nearest);
    };

    const tickFan=()=>{
      fanRaf=0;
      if(!drag.active){
        if(targetPos!==null){
          const diff=targetPos-pos;
          if(Math.abs(diff)<.004||paused){pos=targetPos;targetPos=null;vel=0;}
          else{pos+=diff*.16;vel=0;}
        }else{
          pos+=vel;
          vel*=.91;
          if(Math.abs(vel)<.14){
            const snap=Math.round(pos);
            vel+=(snap-pos)*.09;
            vel*=.76;
          }
          if(Math.abs(vel)<.0006){
            const snap=Math.round(pos);
            if(Math.abs(snap-pos)<.008){pos=snap;vel=0;}
          }
        }
      }
      renderFan();
      if(drag.active||targetPos!==null||Math.abs(vel)>=.0006||Math.abs(Math.round(pos)-pos)>=.008){
        fanRaf=requestAnimationFrame(tickFan);
      }else{
        updateAutoplay();
      }
    };
    const kickFan=()=>{if(!fanRaf)fanRaf=requestAnimationFrame(tickFan);};

    const goToCard=idx=>{
      const d=shortestDelta(pos,idx);
      const next=Math.round(pos)+d;
      vel=0;
      if(paused||reduced.matches){pos=next;targetPos=null;renderFan();syncActive(wrapIdx(next));}
      else{targetPos=next;kickFan();}
    };

    measureFanDeck=()=>{
      stageW=fanStage.clientWidth||innerWidth;
      cardW=fanCards[0]?.offsetWidth||Math.min(640,stageW-48);
      const maxH=Math.max(420,...fanCards.map(c=>c.offsetHeight||0));
      fanStage.style.setProperty('--fan-card-h',maxH+'px');
      fanStage.style.setProperty('--fan-stage-h',(maxH+72)+'px');
      renderFan();
    };

    fanStage.addEventListener('pointerdown',e=>{
      if(e.pointerType==='mouse'&&e.button!==0)return;
      if(e.target.closest('button,a,.view-switch'))return;
      drag.active=true;drag.pointerId=e.pointerId;
      drag.startX=drag.lastX=e.clientX;drag.startY=e.clientY;
      drag.lastTime=performance.now();drag.axis=null;drag.moved=false;
      drag.clickedCard=e.target.closest('[data-fan-card]');
      targetPos=null;vel=0;
    });
    fanStage.addEventListener('pointermove',e=>{
      if(!drag.active||e.pointerId!==drag.pointerId)return;
      const dx=e.clientX-drag.startX,dy=e.clientY-drag.startY;
      if(drag.axis===null){
        if(Math.abs(dx)<=8&&Math.abs(dy)<=8)return;
        if(Math.abs(dx)>1.2*Math.abs(dy)){
          drag.axis='h';drag.moved=true;
          fanStage.dataset.dragging='true';
          try{fanStage.setPointerCapture(e.pointerId);}catch{}
        }else{
          drag.axis='v';drag.active=false;return;
        }
      }
      if(drag.axis!=='h')return;
      const now=performance.now(),step=e.clientX-drag.lastX,dt=Math.max(1,now-drag.lastTime);
      const factor=Math.max(220,cardW*.62);
      pos-=step/factor;
      vel=-(step/factor)/dt*16;
      drag.lastX=e.clientX;drag.lastTime=now;
      kickFan();
    });
    const endDrag=e=>{
      if(!drag.active||e.pointerId!==drag.pointerId)return;
      const wasHorizontal=drag.axis==='h';
      const clicked=drag.clickedCard;
      const moved=drag.moved;
      drag.active=false;drag.axis=null;drag.pointerId=null;drag.clickedCard=null;
      delete fanStage.dataset.dragging;
      if(wasHorizontal){vel*=1.1;kickFan();}
      else if(!moved&&clicked&&clicked.dataset.fanActive!=='true'){goToCard(Number(clicked.dataset.fanCard));}
    };
    fanStage.addEventListener('pointerup',endDrag);
    fanStage.addEventListener('pointercancel',endDrag);
    fanStage.addEventListener('wheel',e=>{
      const horiz=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.shiftKey?e.deltaY:0;
      if(Math.abs(horiz)<=2)return;
      e.preventDefault();
      targetPos=null;
      pos+=horiz*.0028;
      vel=horiz*.0009;
      kickFan();
    },{passive:false});
    fanStage.addEventListener('keydown',e=>{
      if(e.target.closest('video,button,a'))return;
      if(e.key==='ArrowRight'){e.preventDefault();goToCard(activeIdx+1);}
      else if(e.key==='ArrowLeft'){e.preventDefault();goToCard(activeIdx-1);}
    });

    fanDeck.querySelector('[data-fan-prev]')?.addEventListener('click',()=>goToCard(activeIdx-1));
    fanDeck.querySelector('[data-fan-next]')?.addEventListener('click',()=>goToCard(activeIdx+1));
    fanDots.forEach(dot=>dot.addEventListener('click',()=>goToCard(Number(dot.dataset.fanDot))));

    addEventListener('resize',measureFanDeck,{passive:true});
    document.fonts.ready.then(measureFanDeck);
    if('ResizeObserver' in window){const ro=new ResizeObserver(measureFanDeck);fanCards.forEach(c=>ro.observe(c));}
    syncActive(0);
    measureFanDeck();
  }

  // A fine-pointer-only logo menu; Shift keeps the browser's native menu.
  const brandMenu=document.querySelector('.brand-menu');let menuOrigin=null;
  function hideBrand(){brandMenu.hidden=true;}
  document.querySelectorAll('.brand,.genesis-trigger').forEach(brand=>brand.addEventListener('contextmenu',event=>{
    if(event.shiftKey||!matchMedia('(pointer: fine)').matches)return;
    event.preventDefault();menuOrigin=brand;brandMenu.style.setProperty('--menu-x',Math.min(event.clientX,innerWidth-190)+'px');brandMenu.style.setProperty('--menu-y',Math.min(event.clientY,innerHeight-156)+'px');brandMenu.hidden=false;brandMenu.querySelector('button').focus();
  }));
  brandMenu.querySelector('[data-logo-copy]').addEventListener('click',async()=>{
    try{if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable');const svg=document.getElementById('pixel-b');await navigator.clipboard.writeText('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 5" shape-rendering="crispEdges">'+svg.innerHTML+'</svg>');announce(t.svgCopied);}catch{announce(t.svgFailed);}hideBrand();menuOrigin?.focus();
  });
  document.addEventListener('pointerdown',event=>{if(!brandMenu.contains(event.target))hideBrand();},{passive:true});
  brandMenu.addEventListener('keydown',event=>{if(event.key==='Escape'){hideBrand();menuOrigin?.focus();}if(event.key==='Tab')hideBrand();});

  // Explicitly historical, separate from the recorded agent session.
  const genesis=document.getElementById('genesis-dialog');let genesisReturn=null;
  const openGenesis=()=>{if(!genesis.open){genesisReturn=document.activeElement;genesis.showModal();savePreference('sessionStorage','bitcode-genesis','open');}};
  function closeGenesis(){genesis.close();savePreference('sessionStorage','bitcode-genesis','dismissed');}
  genesis.querySelector('[data-genesis-close]').addEventListener('click',closeGenesis);
  genesis.addEventListener('cancel',()=>savePreference('sessionStorage','bitcode-genesis','dismissed'));
  genesis.addEventListener('close',()=>genesisReturn?.focus?.({preventScroll:true}));
  genesis.addEventListener('click',event=>{if(event.target===genesis){const r=genesis.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)closeGenesis();}});
  let typed='';
  document.addEventListener('keydown',event=>{if(event.ctrlKey||event.metaKey||event.altKey||event.target.closest('input,textarea,[contenteditable],dialog'))return;if(event.key.length===1){typed=(typed+event.key).slice(-8);if(typed==='/genesis'){openGenesis();typed='';}}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)videos.forEach(v=>autoPause(v));else updateAutoplay();refreshPlayers();updateLoops();});
  queueFrame();
})();
