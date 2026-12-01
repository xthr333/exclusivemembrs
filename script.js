(() => {
  const cfg=window.EXM_CONFIG||{},$=(s,p=document)=>p.querySelector(s),$$=(s,p=document)=>[...p.querySelectorAll(s)];
  const reducedMotion=matchMedia("(prefers-reduced-motion: reduce)").matches;
  const boot=$("#exmBoot"),skip=$("#bootSkip"),sound=$("#soundToggle");
  if(boot){let released=false,ctx=null,soundOn=false;const release=()=>{if(released)return;released=true;boot.classList.add("boot-release");setTimeout(()=>{boot.remove();try{localStorage.setItem("exmBootComplete","1");}catch(e){}},reducedMotion?120:420);};let seen=false;try{seen=localStorage.getItem("exmBootComplete")==="1";}catch(e){}if(seen){boot.remove();}else{setTimeout(()=>skip?.classList.add("visible"),1000);const normal=setTimeout(release,reducedMotion?500:2800),emergency=setTimeout(release,3200);skip?.addEventListener("click",()=>{clearTimeout(normal);clearTimeout(emergency);release();});sound?.addEventListener("click",()=>{soundOn=!soundOn;sound.setAttribute("aria-pressed",String(soundOn));sound.textContent=`SOUND: ${soundOn?"ON":"OFF"}`;if(soundOn){try{ctx=ctx||new(window.AudioContext||window.webkitAudioContext)();const o=ctx.createOscillator(),g=ctx.createGain();o.type="sine";o.frequency.value=92;g.gain.setValueAtTime(.025,ctx.currentTime);g.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+.09);o.connect(g);g.connect(ctx.destination);o.start();o.stop(ctx.currentTime+.1);}catch(e){}}});}}
  const nav = $('.navbar'), toggle = $('.nav-toggle'), links = $('.nav-links');
  const more = $('.platform-more'), moreSummary = more?.querySelector('summary');
  if (nav && toggle && links) {
    const mobileNav = matchMedia('(max-width: 850px)');
    const closeNav = () => {
      links.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
      if (more) more.open = false;
    };
    nav.classList.add('nav-ready');
    toggle.addEventListener('click', () => {
      if (links.classList.contains('open')) return closeNav();
      links.classList.add('open');
      toggle.setAttribute('aria-expanded', 'true');
    });
    links.addEventListener('click', event => {
      if (event.target.closest('a')) closeNav();
    });
    document.addEventListener('click', event => {
      if (!nav.contains(event.target)) closeNav();
    });
    nav.addEventListener('focusout', event => {
      if (event.relatedTarget && !nav.contains(event.relatedTarget)) closeNav();
    });
    mobileNav.addEventListener?.('change', event => {
      const focused = document.activeElement;
      closeNav();
      if (event.matches && links.contains(focused)) toggle.focus();
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (more?.open) {
        more.open = false;
        if (nav.contains(document.activeElement)) moreSummary?.focus();
      } else if (links.classList.contains('open')) {
        closeNav();
        if (nav.contains(document.activeElement)) toggle.focus();
      }
    });
  }
  const rawPage = (location.pathname.split('/').filter(Boolean).pop() || 'index.html').toLowerCase();
  const page = rawPage.includes('.') ? rawPage : rawPage + '.html';
  $$('.nav-links a[data-page]').forEach(link => {
    if (link.dataset.page !== page) return;
    link.classList.add('active');
    link.setAttribute('aria-current', 'page');
    if (link.closest('.platform-more')) moreSummary?.classList.add('active');
  });
  const reveal=(reducedMotion||typeof IntersectionObserver!=="function")?null:new IntersectionObserver(entries=>entries.forEach(e=>{if(e.isIntersecting){e.target.classList.add("is-visible");reveal.unobserve(e.target);}}),{threshold:.08});$$(".reveal").forEach(el=>reveal?reveal.observe(el):el.classList.add("is-visible"));
  window.getEXMClient=()=>{if(!window.supabase||!cfg.SUPABASE_URL||!cfg.SUPABASE_PUBLISHABLE_KEY)return null;if(!window.__EXM_DB__)window.__EXM_DB__=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_PUBLISHABLE_KEY);return window.__EXM_DB__;};
  const safeUrl=url=>{if(!url)return"";const v=String(url).trim();return/^(https?:\/\/|mailto:|#|[a-z0-9_-]+\.html(?:[?#].*)?$)/i.test(v)?v:"";};
  const normalizeUpdate=u=>({id:String(u.id||u.created_at||u.date||"update"),created_at:u.created_at||u.date||"",category:u.category||"EXM",headline:u.headline||"EXM UPDATE",description:u.description||"",link_text:u.link_text||u.linkText||"OPEN",link_url:u.link_url||u.link||"",featured:Boolean(u.featured)});
  const updateCard=raw=>{
    const update=normalizeUpdate(raw),article=document.createElement("article");
    article.className="transmission-card reveal";
    if(update.featured)article.classList.add("featured");
    const meta=document.createElement("div");
    meta.className="transmission-meta";
    meta.textContent=update.featured ? update.category + " · Featured" : update.category;
    const timestamp=new Date(update.created_at);
    if(Number.isFinite(timestamp.getTime())){
      const time=document.createElement("time");
      time.dateTime=update.created_at;
      const timeZone=/^\d{4}-\d{2}-\d{2}$/.test(update.created_at) ? "UTC" : "America/New_York";
      time.textContent=new Intl.DateTimeFormat("en-US",{dateStyle:"long",timeZone}).format(timestamp);
      meta.append(time);
    }
    const heading=document.createElement("h3"),description=document.createElement("p");
    heading.textContent=update.headline;
    description.textContent=update.description;
    article.append(meta,heading,description);
    const href=safeUrl(update.link_url);
    if(href){
      const link=document.createElement("a");
      link.className="text-link";
      link.href=href;
      link.textContent=update.link_text;
      if(/^https?:\/\//i.test(href)){
        link.textContent+=" ↗";
        link.target="_blank";
        link.rel="noopener noreferrer";
      }
      article.append(link);
    }
    return article;
  };
  const renderUpdates = (target, status, data, message) => {
    target.replaceChildren(...data.map(updateCard));
    status.textContent = message;
    target.setAttribute("aria-busy", "false");
    $$(".reveal", target).forEach(card => reveal ? reveal.observe(card) : card.classList.add("is-visible"));
  };
  const loadFallback=async limit=>{try{const r=await fetch("updates.json",{cache:"no-store"});if(!r.ok)throw new Error(`HTTP ${r.status}`);const j=await r.json(),list=Array.isArray(j)?j:(j.updates||[]);return(limit?list.slice(0,limit):list).map(normalizeUpdate);}catch(e){console.warn("EXM synced fallback unavailable",e);return[];}};
  const currentUpdate=u=>{
    if(["SONGWARS III — MAIN FIELD LOCKED.","OFFICIAL JUDGE PANEL CONFIRMED."].includes(u.headline))return false;
    // Retire superseded Residency launch-stage notices, not the owner's records.
    const text=`${u.headline} ${u.description}`;
    if(/songwars\s+iv/i.test(u.headline)&&/register interest|express interest|interest is open/i.test(u.description+" "+u.link_text))return false;
    if(/songwars|song wars/i.test(text)&&/through the approved.duo music portal|uploaded through.*portal/i.test(text))return false;
    return !(/residency/i.test(text)&&/early access|applications and payments.*closed|public applications.*nov(?:ember)?\.? ?6/i.test(text));
  };
  const mergeUpdates=(...groups)=>{const seen=new Set();return groups.flat().map(normalizeUpdate).filter(currentUpdate).sort((a,b)=>new Date(b.created_at||0)-new Date(a.created_at||0)).filter(u=>{const key=String(u.headline).trim().toLowerCase();if(seen.has(key))return false;seen.add(key);return true;});};
  window.loadEXMUpdates=async targetId => {
    const target = document.getElementById(targetId);
    const status = document.getElementById("updates-status");
    if (!target || !status) return;
    status.textContent = "Loading announcements…";
    target.setAttribute("aria-busy", "true");
    const fallback = mergeUpdates(await loadFallback(0));
    try {
      const db = window.getEXMClient();
      if (!db) throw new Error("Public database client unavailable");
      const query = db.from("exm_updates").select("id,created_at,category,headline,description,link_text,link_url,featured,published")
        .eq("published", true).order("created_at", { ascending: false });
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("Public updates request timed out")), 3500));
      const result = await Promise.race([query, timeout]);
      if (result.error) throw result.error;
      const updates = mergeUpdates(fallback, result.data || []);
      renderUpdates(target, status, updates, updates.length ? "" : "No announcements have been published yet.");
    } catch {
      const message = fallback.length ? "Showing saved announcements. Live updates are temporarily unavailable."
        : "Announcements are temporarily unavailable. Try again in a moment.";
      renderUpdates(target, status, fallback, message);
    }
  };

  const showLatestNotice=u=>{u=normalizeUpdate(u);if(!u.id||!u.headline)return;const key=`exmDismissedUpdate:${u.id}`;try{if(localStorage.getItem(key)==="1")return;}catch(e){}const n=document.createElement("aside");n.className="update-notice";n.setAttribute("role","status");n.setAttribute("aria-label","Latest EXM update");const copy=document.createElement("div");copy.className="update-notice-copy";const meta=document.createElement("span");meta.className="update-notice-meta";meta.textContent=`LATEST // ${String(u.category).toUpperCase()}`;const h=document.createElement("strong");h.textContent=u.headline;const p=document.createElement("p");p.textContent=u.description;copy.append(meta,h,p);const href=safeUrl(u.link_url);if(href){const a=document.createElement("a");a.href=href;a.textContent=`${u.link_text} ↗`;if(/^https?:\/\//i.test(href)){a.target="_blank";a.rel="noopener noreferrer";}copy.appendChild(a);}const x=document.createElement("button");x.type="button";x.className="update-notice-close";x.setAttribute("aria-label","Dismiss this update");x.textContent="×";n.append(copy,x);document.body.appendChild(n);requestAnimationFrame(()=>n.classList.add("show"));const dismiss=()=>{try{localStorage.setItem(key,"1");}catch(e){}n.classList.remove("show");setTimeout(()=>n.remove(),250);};x.addEventListener("click",dismiss);let startX=null,startY=null;n.addEventListener("touchstart",e=>{const t=e.touches[0];startX=t.clientX;startY=t.clientY;},{passive:true});n.addEventListener("touchend",e=>{if(startX===null)return;const t=e.changedTouches[0],dx=t.clientX-startX,dy=t.clientY-startY;if(Math.abs(dx)>65&&Math.abs(dx)>Math.abs(dy))dismiss();startX=startY=null;},{passive:true});};
  window.loadLatestEXMNotice=async()=>{const fallback=mergeUpdates(await loadFallback(0)),db=window.getEXMClient();try{if(!db)throw new Error("Public database client unavailable");const q=db.from("exm_updates").select("id,created_at,category,headline,description,link_text,link_url,featured,published").eq("published",true).order("created_at",{ascending:false}).limit(10);const timeout=new Promise((_,reject)=>setTimeout(()=>reject(new Error("Latest update request timed out")),3500));const result=await Promise.race([q,timeout]);if(result.error)throw result.error;const latest=mergeUpdates(fallback,result.data||[])[0];if(latest)showLatestNotice(latest);}catch(e){if(fallback[0])showLatestNotice(fallback[0]);}};
  // Rollout: latest updates are inline; no unsolicited overlay on each visit.
  const countdown=$("#songwarsCountdown");if(countdown){const target=new Date("2026-11-21T20:00:00-05:00").getTime();const tick=()=>{let d=Math.max(0,target-Date.now());const days=Math.floor(d/86400000);d%=86400000;const hrs=Math.floor(d/3600000);d%=3600000;const mins=Math.floor(d/60000);d%=60000;const secs=Math.floor(d/1000);const set=(id,v)=>{const el=document.getElementById(id);if(el)el.textContent=String(v).padStart(2,"0");};set("cdDays",days);set("cdHours",hrs);set("cdMinutes",mins);set("cdSeconds",secs);if(target<=Date.now())countdown.classList.add("live-now");};tick();setInterval(tick,1000);}
})();

