// Natalie Portmantown: Hot or Not.
// Same database as the map (../store.js). Ratings live in the map's votes table:
//   "like:<name id>" is a Hot (the map already shows it as a like), "not:<name id>" is a Not.
// A map vote for a name at a place with several names also counts as Hot for that name.
// Write-ins are ordinary names, so they show up on the map too.
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const okImg = s => typeof s==='string' && (/^img\/[a-z0-9-]+\.jpg$/.test(s) || /^https:\/\/(upload|thumb)\.wikimedia\.org\/[^\s"'<>?]+$/.test(s));
const imgSrc = s => /^img\//.test(s) ? '../'+s : s;
const HOT = 'like:', NOT = 'not:', CELEB = 'celeb:';
const PER_HOUR = 10, NEAR_KM = 250;
const BAD = new RegExp('(https?:|www\\.|\\.(com|net|org|io|ru)\\b)|\\b(' + ['n[i1!]gg(er|a|uh)s?','f[a@]gg?(ot)?s?','k[i1]kes?','sp[i1]c?ks?','ch[i1]nks?','tr[a@]nn(y|ies)','retards?','c[u*]nts?','wetbacks?','g[o0]{2}ks?','dykes?'].join('|') + ')\\b','i');
const WP = 'https://en.wikipedia.org';

let names = [], votes = {}, reports = {}, me = {uid:null, canWrite:null, isAdmin:false};
let ready = false, failed = false, busy = false;
let REG = [], region = null, regionHow = '';
let deck = [], seen = new Set(), lastRated = null, streak = 0;
let board = 'hot';
let GAZ = null;

// ---------- small helpers ----------
const km = (a,b) => { const R=6371, r=Math.PI/180, dLa=(b.lat-a.lat)*r, dLo=(b.lng-a.lng)*r;
  const h=Math.sin(dLa/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin(dLo/2)**2; return 2*R*Math.asin(Math.sqrt(h)); };
const near = n => region && region.id!=='space' && km(region, n) <= NEAR_KM;
const initials = n => esc((String(n.celeb||n.name||n.text).match(/\b\p{L}/gu)||['?']).slice(0,2).join('').toUpperCase());
const photo = (n,cls) => okImg(n.img) ? `<img class="${cls}" src="${esc(imgSrc(n.img))}" alt="" loading="lazy" draggable="false">` : `<span class="${cls}" aria-hidden="true">${initials(n)}</span>`;
function spans(n){
  if (Array.isArray(n.hl) && n.hl.length) return n.hl.filter(s=>Array.isArray(s)&&s.length===2&&s.every(Number.isInteger));
  const s = hlSpan(n.text, n.celeb); return s ? [s] : [];
}
function fancy(n){
  const t = String(n.text), ss = spans(n).slice().sort((a,b)=>a[0]-b[0]); let out='', at=0;
  for (const [a,b] of ss){ if(a<at||b>t.length) continue; out += esc(t.slice(at,a)) + '<span class="ce">' + esc(t.slice(a,b)) + '</span>'; at=b; }
  return out + esc(t.slice(at));
}
const norm = x => String(x||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const toast = m => { const t=document.createElement('div'); t.className='toast'; t.textContent=m; document.body.append(t); setTimeout(()=>t.remove(), 3200); };
const fail = err => { const m=String(err?.code||err?.message||'');
  return m.includes('rate_limited') ? `You’ve added ${PER_HOUR} names in the last hour. Take a breather and try again later.`
  : m.includes('blocked_words') ? 'That has a link or a word we don’t allow. Try another.'
  : m.includes('needs_wikipedia') ? 'The celebrity needs a Wikipedia article. Pick one from the list.'
  : 'That didn’t save. Check your connection and try again.'; };

// ---------- scores ----------
// hot = likes + map votes for the name; not = nots. Ranked by the Wilson lower bound so 3/3 doesn't beat 40/45.
let S = new Map();
function tally(){
  S = new Map();
  const get = id => { if(!S.has(id)) S.set(id,{hot:0,not:0}); return S.get(id); };
  for (const v of Object.values(votes)) for (const [k,nid] of Object.entries(v||{})){
    if (k.startsWith(CELEB)) continue;
    if (k.startsWith(NOT)) get(nid).not++; else get(nid).hot++;   // likes and place votes both count as hot
  }
}
const score = id => S.get(id) || {hot:0,not:0};
function wilson(s){ const n=s.hot+s.not; if(!n) return 0; const z=1.28, p=s.hot/n;
  return (p + z*z/(2*n) - z*Math.sqrt((p*(1-p)+z*z/(4*n))/n)) / (1+z*z/n); }
const pct = s => s.hot+s.not ? Math.round(100*s.hot/(s.hot+s.not)) : null;
function myRating(n){
  const v = votes[me.uid] || {};
  if (v[NOT+n.id]===n.id) return 'not';
  if (v[HOT+n.id]===n.id || v[n.placeId]===n.id) return 'hot';
  return null;
}
const isMine = n => n.by && n.by===me.uid;
const reportedByMe = n => !!(reports[me.uid]||{})[n.id];

// ---------- the deck ----------
function buildDeck(){
  const pool = names.filter(n => !myRating(n) && !isMine(n) && !reportedByMe(n) && !seen.has(n.id));
  const r = n => { const s=score(n.id); return Math.random()*3 - Math.min(s.hot+s.not, 20)*0.08; };   // a bit random, fewer ratings first
  const local = pool.filter(near).map(n=>[r(n)+1,n]).sort((a,b)=>b[0]-a[0]).map(x=>x[1]);
  const rest = pool.filter(n=>!near(n)).map(n=>[r(n),n]).sort((a,b)=>b[0]-a[0]).map(x=>x[1]);
  deck = [];   // about one local in three, while there are any
  while (local.length || rest.length){
    if (local.length && (deck.length%3===0 || !rest.length)) deck.push(local.shift());
    else deck.push(rest.shift());
  }
}
function cardHTML(n, under){
  const s = score(n.id), legend = region?.people?.some(p=>norm(p.name)===norm(n.celeb) || p.wiki===n.wiki);
  const tags = [near(n)?'<span class="tag near">Near you</span>':'', legend?'<span class="tag legend">Local legend</span>':'', n.approved===false?'<span class="tag fresh">New</span>':''].join('');
  const place = String(n.place||'');
  return `<article class="card${under?' under':''}" data-id="${esc(n.id)}" aria-label="${esc(n.text)}">
    <span class="stamp hot">HOT</span><span class="stamp not">NOT</span>
    ${photo(n,'ph')}
    <div class="where">📍 ${esc(place)} ${tags}</div>
    <div class="name">${fancy(n)}</div>
    <div class="parts">${n.wiki?`<a href="${esc(n.wiki)}" target="_blank" rel="noopener">${esc(n.celeb)}</a>`:esc(n.celeb||'')} × ${esc(place.split(',')[0])}</div>
    ${n.credit?`<div class="by">by ${esc(n.credit)}</div>`:''}
  </article>`;
}
function renderDeck(){
  const el = $('deck');
  if (!ready){ el.innerHTML = `<div class="empty"><h2>${failed?'Can’t connect':'Loading…'}</h2>${failed?'<p class="mute">Check your connection and reload.</p>':''}</div>`; setActions(false); return; }
  const [a,b] = deck;
  if (!a){
    el.innerHTML = `<div class="empty"><h2>You rated them all!</h2><p class="mute">Now it’s your turn. Make one with a local legend, or check the leaderboard.</p>
      <div class="row" style="justify-content:center"><button class="primary" data-goto="local">Make one</button><button class="ghost" data-goto="top">Leaderboard</button></div></div>`;
    setActions(false); return;
  }
  el.innerHTML = (b?cardHTML(b,true):'') + cardHTML(a,false);
  setActions(true); hookDrag(el.querySelector('.card:not(.under)'));
}
const setActions = on => ['hotBtn','notBtn','betterBtn'].forEach(id=>$(id).disabled=!on || me.canWrite===false);
function renderStats(){
  const v = votes[me.uid]||{}, rated = Object.keys(v).filter(k=>k.startsWith(HOT)||k.startsWith(NOT)).length;
  const mine = names.filter(isMine), heat = mine.reduce((t,n)=>t+score(n.id).hot,0);
  $('stats').innerHTML = `<span><b>${rated}</b> rated</span><span>🔥 <b>${streak}</b> streak</span>${mine.length?`<span><b>${heat}</b> hot on yours</span>`:''}`;
}
function renderLast(){
  const n = lastRated && names.find(x=>x.id===lastRated.id);
  if (!n){ $('last').innerHTML=''; return; }
  const s = score(n.id), p = pct(s), total = s.hot+s.not;
  $('last').innerHTML = `You said <b>${lastRated.how==='hot'?'hot 🔥':'not 🧊'}</b> to ${esc(n.text)}. `
    + (total>1 ? `<b>${p}%</b> say hot (${total} ratings).` : 'You’re the first to rate it.')
    + ` <button id="undo">Undo</button>`
    + (total>1?`<span class="meter" aria-hidden="true"><i style="width:${p}%"></i></span>`:'');
}

// ---------- rating ----------
async function rate(how){
  const n = deck[0]; if (!n || busy || !me.uid) return;
  const card = document.querySelector(`.card[data-id="${CSS.escape(n.id)}"]`);
  if (card){ card.style.transform = `translateX(${how==='hot'?120:-120}%) rotate(${how==='hot'?18:-18}deg)`; card.style.opacity='0'; }
  deck.shift(); seen.add(n.id);
  const before = votes[me.uid], mine = {...(before||{})};
  delete mine[HOT+n.id]; delete mine[NOT+n.id];
  mine[(how==='hot'?HOT:NOT)+n.id] = n.id;
  votes = {...votes, [me.uid]: mine}; tally();
  lastRated = {id:n.id, how}; streak++;
  setTimeout(()=>{ renderDeck(); renderLast(); renderStats(); }, card?220:0);
  busy = true;
  try{ await Store.setMyVotes(mine); }
  catch(err){ votes = {...votes, [me.uid]: before}; tally(); deck.unshift(n); seen.delete(n.id); lastRated=null; streak=Math.max(0,streak-1); renderAll(); toast(fail(err)); }
  busy = false;
}
async function undo(){
  if (!lastRated || busy) return;
  const n = names.find(x=>x.id===lastRated.id); if (!n) return;
  const before = votes[me.uid], mine = {...(before||{})};
  delete mine[HOT+n.id]; delete mine[NOT+n.id];
  votes = {...votes, [me.uid]: mine}; tally();
  seen.delete(n.id); deck.unshift(n); lastRated = null; streak = Math.max(0, streak-1);
  renderAll(); busy = true;
  try{ await Store.setMyVotes(mine); }catch(err){ votes={...votes,[me.uid]:before}; tally(); renderAll(); toast(fail(err)); }
  busy = false;
}
function hookDrag(card){
  if (!card) return;
  let x0=null, y0=0, dx=0, id=null;
  const hot = card.querySelector('.stamp.hot'), not = card.querySelector('.stamp.not');
  card.addEventListener('pointerdown', e=>{ if (e.target.closest('a')) return; x0=e.clientX; y0=e.clientY; dx=0; id=e.pointerId; });
  card.addEventListener('pointermove', e=>{
    if (x0==null || e.pointerId!==id) return;
    dx = e.clientX-x0; const dy = e.clientY-y0;
    if (Math.abs(dx)<8 && !card.classList.contains('drag')) return;
    if (!card.classList.contains('drag')){ if (Math.abs(dy)>Math.abs(dx)) { x0=null; return; } card.classList.add('drag'); card.setPointerCapture(id); }
    card.style.transform = `translateX(${dx}px) rotate(${dx/18}deg)`;
    hot.style.opacity = Math.max(0, Math.min(1, dx/90)); not.style.opacity = Math.max(0, Math.min(1, -dx/90));
  });
  const end = ()=>{
    if (x0==null) return; x0=null;
    if (!card.classList.contains('drag')) return;
    card.classList.remove('drag');
    if (Math.abs(dx) > Math.min(110, card.offsetWidth*0.28)) rate(dx>0?'hot':'not');
    else { card.style.transform=''; hot.style.opacity=0; not.style.opacity=0; }
  };
  card.addEventListener('dragstart', e=>e.preventDefault());
  card.addEventListener('pointerup', end); card.addEventListener('pointercancel', end);
}

// ---------- leaderboards ----------
function row(rank, n, extra=''){
  const s = score(n.id), p = pct(s);
  return `<li><span class="rk">${rank}</span>${photo(n,'ph')}<span><b>${fancy(n)}</b><small>${esc(n.place)}${n.credit?' · by '+esc(n.credit):''}${extra}</small></span>
    <span class="sc">${p==null?'<small>no votes</small>':`🔥 ${p}%<small><br>${s.hot+s.not} vote${s.hot+s.not===1?'':'s'}</small>`}</span></li>`;
}
const ranked = list => list.filter(n=>{ const s=score(n.id); return s.hot+s.not>0; }).sort((a,b)=>wilson(score(b.id))-wilson(score(a.id)) || score(b.id).hot-score(a.id).hot);
function renderBoard(){
  document.querySelectorAll('#topSeg button').forEach(b=>b.setAttribute('aria-selected', b.dataset.board===board));
  const el = $('board'), none = m => `<li class="none">${m}</li>`;
  if (board==='hot'){ const l = ranked(names).slice(0,50); el.innerHTML = l.length ? l.map((n,i)=>row(i+1,n)).join('') : none('No votes yet. Go play!'); }
  else if (board==='near'){ const l = ranked(names.filter(near)).slice(0,50);
    el.innerHTML = l.length ? l.map((n,i)=>row(i+1,n)).join('') : none(`Nothing rated near ${esc(region?.name||'you')} yet. Make the first one in Local.`); }
  else if (board==='mine'){ const l = names.filter(isMine).sort((a,b)=>wilson(score(b.id))-wilson(score(a.id)));
    el.innerHTML = l.length ? l.map((n,i)=>row(i+1,n)).join('') : none('You haven’t added any yet. Tap “I can do better” on a card, or make one in Local.'); }
  else {   // creators: total hot votes on everything they're credited with
    const by = new Map();
    for (const n of names){ const k = norm(n.credit); if (!k) continue;
      if (!by.has(k)) by.set(k,{who:n.credit.trim(), hot:0, count:0, best:null});
      const c = by.get(k), s = score(n.id); c.hot += s.hot; c.count++; if (!c.best || wilson(s)>wilson(score(c.best.id))) c.best=n; }
    const l = [...by.values()].sort((a,b)=>b.hot-a.hot || b.count-a.count).slice(0,50);
    el.innerHTML = l.length ? l.map((c,i)=>`<li><span class="rk">${i+1}</span>${photo(c.best,'ph')}<span><b>${esc(c.who)}</b><small>${c.count} name${c.count===1?'':'s'} · best: ${esc(c.best.text)}</small></span><span class="sc">🔥 ${c.hot}</span></li>`).join('') : none('No credits yet.');
  }
}

// ---------- region: a rough area from the time zone, or the browser's location if allowed ----------
async function loadRegions(){
  try{ REG = (await (await fetch('legends.json')).json()).regions; }catch{ REG = []; }
  let saved=null; try{ saved = JSON.parse(localStorage.getItem('npt-region')||'null'); }catch{}
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  if (saved && REG.find(r=>r.id===saved.id)) setRegion(REG.find(r=>r.id===saved.id), saved.how);
  else { const r = REG.find(r=>r.tz.includes(tz)); setRegion(r || null, r ? 'tz' : ''); }
}
function setRegion(r, how, save){
  region = r; regionHow = how||'';
  if (save) try{ localStorage.setItem('npt-region', JSON.stringify({id:r.id, how})); }catch{}
  $('regionName').textContent = r ? r.name : 'Pick your area';
  renderLocal(); if (ready){ buildDeck(); renderDeck(); renderBoard(); }
}
function locate(){
  if (!navigator.geolocation){ toast('Your browser can’t share a location. Pick an area instead.'); return; }
  navigator.geolocation.getCurrentPosition(pos=>{
    const at = {lat:+pos.coords.latitude.toFixed(1), lng:+pos.coords.longitude.toFixed(1)};   // rough on purpose, and never sent anywhere
    const best = REG.filter(r=>r.id!=='space').map(r=>[km(at,r),r]).sort((a,b)=>a[0]-b[0])[0];
    if (!best) return;
    setRegion(best[1], best[0] > NEAR_KM*1.6 ? 'far' : 'gps', true);
    $('regions').open && $('regions').close();
    toast(best[0] > NEAR_KM*1.6 ? `We don’t have your area yet. The closest is ${best[1].name}.` : `Set to ${best[1].name}.`);
  }, ()=>toast('No location. Pick an area instead.'), {maximumAge:36e5, timeout:10000, enableHighAccuracy:false});
}
function renderRegionList(){
  $('regionList').innerHTML = REG.map(r=>`<li><button data-region="${esc(r.id)}" aria-pressed="${region?.id===r.id}">${esc(r.name)}<small>${r.people.length} legend${r.people.length===1?'':'s'}</small></button></li>`).join('');
}
function renderLocal(){
  const r = region;
  $('localTitle').textContent = r ? `${r.name} legends` : 'Local legends';
  $('localWhy').textContent = !r ? 'Pick your area to see the local TV faces you grew up with.'
    : regionHow==='tz' ? 'Guessed from your time zone. Use your location or pick an area if that’s wrong.'
    : regionHow==='far' ? 'We don’t have your area yet, so here’s the closest one.'
    : 'The weather guys, anchors and kids’ show hosts from your local TV.';
  $('legends').innerHTML = (r?.people||[]).map((p,i)=>`<li>${photo({...p,celeb:p.name},'ph')}<div><b>${esc(p.name)}</b><p>${esc(p.role)}</p>
    <button class="primary" data-legend="${i}">Make a portmantown</button><a href="${esc(p.wiki)}" target="_blank" rel="noopener">Wikipedia</a></div></li>`).join('');
  const l = ready ? ranked(names.filter(near)).slice(0,10) : [];
  $('nearBoard').innerHTML = l.length ? l.map((n,i)=>row(i+1,n)).join('') : `<li class="none">Nothing rated near you yet. Be the first.</li>`;
}

// ---------- writing a portmantown ----------
let W = null;   // {mode:'better'|'new', place:{placeId,place,lat,lng,tier}|null, against}
let placeHits = [], celebHits = [], ideaTimer = null;
async function loadGaz(){
  if (GAZ) return GAZ;
  try{ const d = await (await fetch('../places.json')).json();
    GAZ = d.cities.map(([n,reg,lat,lng,pop])=>({n:`${n}, ${reg}`, k:norm(n), f:norm(`${n} ${reg} ${d.states[reg]||''}`), lat, lng, pop, tier:pop>=1e6?2:3}));
  }catch{ GAZ = []; }
  return GAZ;
}
function placesFrom(){   // existing places first (joining their vote), then cities
  const by = new Map();
  for (const n of names) if (!by.has(n.placeId)) by.set(n.placeId,{placeId:n.placeId, place:n.place, lat:n.lat, lng:n.lng, tier:n.tier, k:norm(n.place.split(',')[0]), existing:n});
  return [...by.values()];
}
function nearbyPlaces(){
  if (!region || region.id==='space') return (GAZ||[]).slice().sort((a,b)=>b.pop-a.pop).slice(0,8).map(g=>({place:g.n, lat:g.lat, lng:g.lng, tier:g.tier}));
  const ex = placesFrom().filter(p=>km(region,p)<=NEAR_KM*0.6).map(p=>({...p, pop:1e9}));
  const cs = (GAZ||[]).filter(g=>km(region,g)<=120).sort((a,b)=>b.pop-a.pop).slice(0,10).map(g=>({place:g.n, lat:g.lat, lng:g.lng, tier:g.tier, pop:g.pop}));
  const out=[], seenK=new Set();
  for (const p of [...cs, ...ex]){ const k=norm(p.place.split(',')[0]); if(!seenK.has(k)){ seenK.add(k); out.push(p); } }
  return out.slice(0,10);
}
function openWrite(mode, opts={}){
  if (me.canWrite===false){ toast('Writing is closed right now.'); return; }
  W = {mode, place: opts.place||null, against: opts.against||null};
  $('writeTitle').textContent = mode==='better' ? 'I can do better' : 'Make a portmantown';
  $('writeWhy').innerHTML = mode==='better' ? `Beat <b>${esc(opts.against.text)}</b> for ${esc(opts.against.place)}. Yours goes up against it on the map, and into the deck for everyone to rate.`
    : opts.legend ? `${esc(opts.legend.name)}: ${esc(opts.legend.role)}` : 'Mash a person and a place into one name.';
  $('placeLabel').hidden = mode==='better';
  $('wPlace').value = W.place ? W.place.place : '';
  $('wCeleb').value = opts.legend ? opts.legend.name : '';
  W.legend = opts.legend || null;
  $('wText').value = ''; $('wMsg').textContent = ''; $('placeSugg').innerHTML=''; $('celebSugg').innerHTML='';
  try{ $('wCredit').value = localStorage.getItem('npt-credit')||''; }catch{}
  $('write').showModal();
  loadGaz().then(()=>{ if (mode==='new' && !W.place) showNearby(); ideas(); });
  setTimeout(()=>{ const f = mode==='new' && !opts.legend ? 'wCeleb' : mode==='new' ? 'wPlace' : 'wText'; if (!matchMedia('(pointer:coarse)').matches) $(f)?.focus(); }, 50);
}
function showNearby(){
  placeHits = nearbyPlaces();
  $('placeSugg').innerHTML = placeHits.length ? `<li class="mute small">Near ${esc(region?.name||'you')}:</li>` + placeHits.map((g,i)=>`<li><button type="button" data-place="${i}">${esc(g.place)}${g.existing?`<small>already “${esc(g.existing.text)}”, yours goes up against it</small>`:''}</button></li>`).join('') : '';
}
function findPlaces(q){
  const k = norm(q); if (!k) return [];
  const out=[], seenK=new Set(), add=g=>{ const key=norm(g.place); if(!seenK.has(key)&&out.length<6){ seenK.add(key); out.push(g); } };
  for (const p of placesFrom()) if (p.k.startsWith(k) || norm(p.place).startsWith(k)) add(p);
  const hits=(GAZ||[]).filter(g=>g.k.startsWith(k)||g.f.startsWith(k)).sort((a,b)=>(b.k===k)-(a.k===k) || b.pop-a.pop);
  for (const g of hits) add({place:g.n, lat:g.lat, lng:g.lng, tier:g.tier});
  return out;
}
function ideas(){
  clearTimeout(ideaTimer);
  ideaTimer = setTimeout(()=>{
    const celeb = $('wCeleb').value.trim(), place = W?.place?.place || W?.against?.place || '';
    const list = celeb && place ? blends(celeb, place) : [];
    $('ideas').innerHTML = list.length ? `<span>Ideas (tap to use, then make it better):</span>` + list.map(t=>`<button type="button" data-idea="${esc(t)}">${esc(t)}</button>`).join('') : '';
  }, 150);
}
const wikiCache = new Map(), humanCache = new Map();
async function wikiLookup(celeb){
  const k = String(celeb||'').trim(); if (!k) return null;
  const legend = (W?.legend && norm(W.legend.name)===norm(k)) ? W.legend : REG.flatMap(r=>r.people).find(p=>norm(p.name)===norm(k));
  if (legend) return {celeb:legend.name, wiki:legend.wiki, img:legend.img};
  if (wikiCache.has(k.toLowerCase())) return wikiCache.get(k.toLowerCase());
  let out = null;
  try{
    const r = await fetch(`${WP}/api/rest_v1/page/summary/${encodeURIComponent(k.replace(/ /g,'_'))}?redirect=true`);
    if (r.ok){ const d = await r.json();
      if (d.type==='standard' && d.titles?.canonical){
        const img = (d.thumbnail?.source||'').replace(/\?.*$/,'').replace(/\/\d+px-/,'/330px-');
        out = {celeb:d.titles.normalized||d.title||k, wiki:`${WP}/wiki/${d.titles.canonical}`, img:okImg(img)?img:''};
      } }
  }catch{}
  const reuse = names.find(n=>norm(n.celeb)===norm(k) && okImg(n.img));
  if (out && reuse && /^img\//.test(reuse.img)) out.img = reuse.img;
  wikiCache.set(k.toLowerCase(), out); return out;
}
async function onlyPeople(pages){
  const ids=[...new Set(pages.map(p=>p.qid).filter(q=>q&&!humanCache.has(q)))];
  if (ids.length){
    const ctl=new AbortController(), t=setTimeout(()=>ctl.abort(),3000);
    try{ const r=await fetch('https://query.wikidata.org/sparql?format=json&query='+encodeURIComponent(`SELECT ?i WHERE { VALUES ?i { ${ids.map(q=>'wd:'+q).join(' ')} } ?i wdt:P31 wd:Q5 }`),{signal:ctl.signal});
      const yes=new Set((await r.json()).results.bindings.map(b=>b.i.value.split('/').pop())); ids.forEach(q=>humanCache.set(q,yes.has(q)));
    }catch{ return pages.filter(p=>/\b(born|\d{3,4}\s*[–-]\s*\d{3,4})\b/.test(p.desc)); }
    finally{ clearTimeout(t); }
  }
  return pages.filter(p=>humanCache.get(p.qid));
}
let celebTimer=null;
function suggestCelebs(){
  clearTimeout(celebTimer);
  celebTimer = setTimeout(async()=>{
    const q = $('wCeleb').value.trim(); if (q.length<2){ $('celebSugg').innerHTML=''; return; }
    const legends = REG.flatMap(r=>r.people.map(p=>({title:p.name, desc:`${r.name}: ${p.role}`}))).filter(p=>norm(p.title).startsWith(norm(q))).slice(0,3);
    let people = [];
    try{ const r = await fetch(`${WP}/w/api.php?action=query&format=json&origin=*&redirects=1&generator=prefixsearch&gpsnamespace=0&gpslimit=15&gpssearch=${encodeURIComponent(q)}&prop=pageprops|description&ppprop=wikibase_item`);
      const pages = Object.values((await r.json()).query?.pages||{}).sort((a,b)=>a.index-b.index).map(p=>({title:p.title, desc:p.description||'', qid:p.pageprops?.wikibase_item}));
      people = (await onlyPeople(pages)).slice(0,5);
    }catch{}
    if ($('wCeleb').value.trim()!==q) return;
    celebHits = [...legends, ...people.filter(p=>!legends.some(l=>l.title===p.title))].slice(0,6);
    $('celebSugg').innerHTML = celebHits.map((p,i)=>`<li><button type="button" data-celeb="${i}">${esc(p.title)}${p.desc?`<small>${esc(p.desc)}</small>`:''}</button></li>`).join('');
  }, 250);
}
async function submitWrite(){
  const say = m => $('wMsg').textContent = m;
  if (!ready || !W) { say('Not connected yet. Try again in a moment.'); return; }
  const text = $('wText').value.trim(), celeb = $('wCeleb').value.trim(), credit = $('wCredit').value.trim();
  const p = W.mode==='better' ? {placeId:W.against.placeId, place:W.against.place, lat:W.against.lat, lng:W.against.lng, tier:W.against.tier} : W.place;
  if (!p){ say('Pick a place from the list.'); return; }
  if (!celeb){ say('Who’s the celebrity?'); return; }
  if (!text){ say('Type your portmantown.'); return; }
  if (!me.isAdmin && [text,celeb,credit].some(x=>BAD.test(x))){ say('That has a link or a word we don’t allow. Try another.'); return; }
  if (!me.isAdmin && names.filter(n=>n.by===me.uid && n.at>Date.now()-3600e3).length>=PER_HOUR){ say(`You’ve added ${PER_HOUR} names in the last hour. Take a breather.`); return; }
  // join the existing place if one has the same name nearby
  const same = p.placeId ? p : placesFrom().find(x=>norm(x.place)===norm(p.place) && km(x,p)<30);
  if (same && names.some(n=>n.placeId===same.placeId && norm(n.text)===norm(text))){ say('That one is already there.'); return; }
  try{ localStorage.setItem('npt-credit', credit); }catch{}
  say('Checking Wikipedia…'); $('wSubmit').disabled = true;
  try{
    const w = await wikiLookup(celeb);
    if (!w){ say(`We couldn’t find a Wikipedia article for “${celeb}”. Pick a name from the list.`); return; }
    const placeId = same ? same.placeId : (p.place.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,40)||'place')+'-'+Math.random().toString(36).slice(2,7);
    const at = same ? {place:same.place, lat:same.lat, lng:same.lng, tier:same.tier||3} : {place:p.place, lat:p.lat, lng:p.lng, tier:p.tier||3};
    const s = hlSpan(text, w.celeb);
    say('Adding…');
    await Store.addName({placeId, ...at, text, celeb:w.celeb, hl:s?[s]:[], img:w.img, wiki:w.wiki, credit, note:'', approved:!!me.isAdmin});
    $('write').close();
    if (W.mode==='better' && deck[0]?.id===W.against.id && !myRating(W.against)) rate('not');
    toast(`Added ${text}! It’s in everyone’s deck now. Check “Mine” on the leaderboard.`);
  }catch(err){ say(fail(err)); }
  finally{ $('wSubmit').disabled = false; }
}

// ---------- tabs ----------
function showTab(t){
  for (const s of ['play','top','local']){ $('tab-'+s).hidden = s!==t; const b=$('nav-'+s); b.toggleAttribute('aria-current', s===t); if (s===t) b.setAttribute('aria-current','page'); }
  if (t==='top') renderBoard(); if (t==='local') renderLocal();
  scrollTo(0,0);
  history.replaceState(null,'', t==='play'?location.pathname:'#'+t);
}

// ---------- events ----------
document.addEventListener('click', e=>{
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.tab) showTab(t.dataset.tab);
  else if (t.dataset.goto) showTab(t.dataset.goto);
  else if (t.id==='hotBtn') rate('hot');
  else if (t.id==='notBtn') rate('not');
  else if (t.id==='betterBtn' && deck[0]) openWrite('better', {against:deck[0]});
  else if (t.id==='undo') undo();
  else if (t.dataset.board){ board = t.dataset.board; renderBoard(); }
  else if (t.id==='regionBtn' || t.id==='pickRegion'){ renderRegionList(); $('regions').showModal(); }
  else if (t.id==='regionsClose') $('regions').close();
  else if (t.id==='locateBtn' || t.id==='locate2') locate();
  else if (t.dataset.region){ setRegion(REG.find(r=>r.id===t.dataset.region), 'picked', true); $('regions').close(); }
  else if (t.dataset.legend!=null){ const p = region?.people[+t.dataset.legend]; if (p) openWrite('new', {legend:p}); }
  else if (t.id==='makeOwn') openWrite('new');
  else if (t.id==='wCancel') $('write').close();
  else if (t.dataset.place!=null){ const g = placeHits[+t.dataset.place]; if (g){ W.place = g; $('wPlace').value = g.place; $('placeSugg').innerHTML=''; ideas(); } }
  else if (t.dataset.celeb!=null){ const p = celebHits[+t.dataset.celeb]; if (p){ $('wCeleb').value = p.title; $('celebSugg').innerHTML=''; ideas(); } }
  else if (t.dataset.idea){ $('wText').value = t.dataset.idea; $('wText').focus(); }
});
$('writeForm').addEventListener('submit', e=>{ e.preventDefault(); submitWrite(); });
$('wPlace').addEventListener('input', ()=>{ W.place = null; const q=$('wPlace').value; if (!q.trim()) { showNearby(); return; }
  placeHits = findPlaces(q); $('placeSugg').innerHTML = placeHits.map((g,i)=>`<li><button type="button" data-place="${i}">${esc(g.place)}${g.existing?`<small>already “${esc(g.existing.text)}”, yours goes up against it</small>`:''}</button></li>`).join(''); });
$('wCeleb').addEventListener('input', ()=>{ suggestCelebs(); ideas(); });
document.addEventListener('keydown', e=>{
  if ($('tab-play').hidden || document.querySelector('dialog[open]') || /INPUT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  if (e.key==='ArrowRight') rate('hot'); else if (e.key==='ArrowLeft') rate('not');
  else if ((e.key==='b'||e.key==='B') && deck[0]) openWrite('better',{against:deck[0]});
});
for (const d of ['write','regions']) $(d).addEventListener('click', e=>{ if (e.target===$(d)) $(d).close(); });   // tap outside closes

// ---------- start ----------
function renderAll(){ renderDeck(); renderStats(); renderLast(); if (!$('tab-top').hidden) renderBoard(); if (!$('tab-local').hidden) renderLocal(); }
let first = true;
function onData(){
  tally();
  if (!ready) return;
  if (first){ first=false; buildDeck(); renderAll(); return; }
  // live updates: keep the card in front, add anything new to the back of the deck
  const ids = new Set(names.map(n=>n.id));
  deck = deck.filter(n=>ids.has(n.id)).map(n=>names.find(x=>x.id===n.id));
  const inDeck = new Set(deck.map(n=>n.id));
  for (const n of names) if (!inDeck.has(n.id) && !seen.has(n.id) && !myRating(n) && !isMine(n) && !reportedByMe(n)) deck.push(n);
  if (!deck[0] || !document.querySelector(`.card[data-id="${CSS.escape(deck[0].id)}"]`)) renderDeck();
  renderStats(); renderLast(); if (!$('tab-top').hidden) renderBoard(); if (!$('tab-local').hidden) renderLocal();
}
(async ()=>{
  if (location.hash==='#top') showTab('top'); else if (location.hash==='#local') showTab('local');
  renderDeck(); await loadRegions();
  let got = {names:false, votes:false};
  const go = () => { if (got.names && got.votes && !ready){ ready = true; } onData(); };
  try{
    me = await Store.init();
    if (!me.ok) throw new Error('no store');
    Store.onNames(v=>{ names=v; got.names=true; go(); }, ()=>{});
    Store.onVotes(v=>{ votes=v; got.votes=true; go(); }, ()=>{});
    Store.onReports(v=>{ reports=v; if (ready) onData(); }, ()=>{});
  }catch{ failed = true; renderDeck(); }
})();
}
