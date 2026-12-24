/* Road closure pins for the Flood Watch map. window.PINS = {mode, api, test}: mode is 'public' (read only) or 'eoc' (staff can
   add and edit), api is where the pins are kept, test shows the TEST label. The server and the EOC page are in closures/. */
(function () {
'use strict';
const CFG = window.PINS || {}, EOC = CFG.mode === 'eoc', API = CFG.api || '/api', map = window.__map, wrap = document.getElementById('mapWrap');
const POLL = EOC ? 15e3 : 30e3, STALE = 3 * 60e3, SOON = 60 * 60e3;
const span = h => !h ? 'No timer' : h > 24 && h % 24 === 0 ? h / 24 + ' days' : h + ' hours';
let DEF = 24, HIDE = 7;                                    // default timer in hours, and days until a lapsed pin hides: both come from closures/worker.js
const hours = () => [...new Set([6, 12, 24, 48, DEF])].sort((a, b) => a - b).concat(0).map(h => [h, span(h)]);
const KIND = {barricade: 'Barricade placed', closed: 'Road closed'}, COLOR = {barricade: '#b84e00', closed: '#b3201a'};
const GLYPH = {
  barricade: c => `<path d="M10 13v12M24 13v12" stroke="#fff" stroke-width="2.4"/><rect x="6" y="11" width="22" height="7" rx="1.5" fill="#fff"/><path d="M11 18l4-7M18 18l4-7" stroke="${c}" stroke-width="2.6"/>`,
  closed: () => '<rect x="7" y="13.5" width="20" height="7" rx="1.5" fill="#fff"/>'};
const OLD = '#5f6f7c', icon = (k, c = COLOR[k]) => `<svg viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="17" fill="${c}"/>${GLYPH[k](c)}</svg>`;
const pinSVG = (k, c) => `<svg viewBox="0 0 46 56" aria-hidden="true"><path d="M23 54C17 44 3 36 3 22a20 20 0 0 1 40 0c0 14-14 22-20 32z" fill="${c}" stroke="#fff" stroke-width="2.5"/><g transform="translate(6 5)">${GLYPH[k](c)}</g></svg>`;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const phone = () => matchMedia('(max-width:760px)').matches;

// ---------------------------------------------------------------- state
let me = null, pins = [], updated = null, okAt = 0, skew = 0, failed = false, ready = false;
let view = 'list', draft = null, sel = null, err = '', busy = false, history = null, undo = null, toastT = 0;
const markers = new Map();
const now = () => Date.now() + skew;                       // server time, so a wrong clock on one computer does not shift timers
const lapsed = p => p.status !== 'reopened' && p.expires_at != null && p.expires_at <= now();
const day = t => new Date(t).toDateString();
const clock = t => new Date(t).toLocaleTimeString('en-US', {hour: 'numeric', minute: '2-digit'});
const when = t => (day(t) === day(now()) ? '' : new Date(t).toLocaleDateString('en-US', {weekday: 'short', month: 'short', day: 'numeric'}) + ', ') + clock(t);
const left = ms => { const m = Math.max(1, Math.round(ms / 60e3)); return m < 60 ? m + ' min' : Math.round(m / 60) + ' hr'; };

const box = document.createElement('section'); box.id = 'rc'; box.setAttribute('aria-label', 'Road closures');
document.getElementById('scroll').prepend(box);
if (CFG.test) { const test = document.createElement('div'); test.className = 'rc-test'; test.textContent = 'TEST: these are not real closures'; document.querySelector('.brand .sub').replaceWith(test); }

async function call(path, method, data) {
  let r;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15e3);
  try { r = await fetch(API + path, {method: method || 'GET', cache: 'no-store', signal: ctl.signal, headers: data ? {'content-type': 'application/json'} : {}, body: data ? JSON.stringify(data) : undefined}); }
  catch { throw Object.assign(new Error('No connection. Nothing was saved. Try again.'), {status: 0}); }
  finally { clearTimeout(t); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong. Try again.'), {status: r.status, pin: j.pin});
  return j;
}

// ---------------------------------------------------------------- road names
let roads = null;
if (EOC) fetch('/road_names.json').then(r => r.json()).then(j => { roads = j.roads; }).catch(() => {});
function nearestRoad(lng, lat) {
  const kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540; let best = 120, name = '';     // metres
  for (const n in roads || {}) for (const l of roads[n]) for (let i = 0; i + 3 < l.length; i += 2) {
    const ax = (l[i] - lng) * kx, ay = (l[i + 1] - lat) * ky, dx = (l[i + 2] - l[i]) * kx, dy = (l[i + 3] - l[i + 1]) * ky, q = dx * dx + dy * dy;
    const t = q ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / q)) : 0, d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best) { best = d; name = n; }
  }
  return name;
}

// ---------------------------------------------------------------- pins on the map
function drawPins() {
  const show = pins.filter(p => p.status !== 'reopened' && !(draft && draft.id === p.id));
  if (EOC && draft && view === 'form') show.push(Object.assign({}, draft, {id: 'draft'}));
  const keep = new Set(show.map(p => p.id));
  for (const [id, m] of markers) if (!keep.has(id)) { m.remove(); markers.delete(id); }
  for (const p of show) {
    let m = markers.get(p.id);
    if (!m) {
      const el = document.createElement('button'); el.type = 'button';
      el.addEventListener('click', e => { e.stopPropagation(); if (el.dataset.id !== 'draft') select(el.dataset.id, true); });
      m = new maplibregl.Marker({element: el, anchor: 'bottom'}).setLngLat([p.lng, p.lat]).addTo(map); markers.set(p.id, m); el.dataset.id = p.id;
    }
    const el = m.getElement();
    m.setLngLat([p.lng, p.lat]);
    const old = p.id !== 'draft' && lapsed(p), look = p.kind + old;
    if (el.dataset.k !== look) { el.innerHTML = pinSVG(p.kind, old ? OLD : COLOR[p.kind]); el.dataset.k = look; }
    el.classList.add('rc-pin'); el.classList.toggle('on', p.id === 'draft' || p.id === sel);
    el.setAttribute('aria-label', `${p.road || 'New pin'}, ${KIND[p.kind]}${old ? ', not recently confirmed' : ''}`);
  }
}
let pop = null;
function select(id, fromMap) {
  const p = pins.find(q => q.id === id); if (!p) return;
  if (EOC) { if (view === 'form') return; return edit(p); }
  sel = id; render(); if (pop) pop.remove();
  pop = new maplibregl.Popup({maxWidth: '260px', offset: [0, -52]}).setLngLat([p.lng, p.lat])
    .setHTML(`<div class="pp-t">${esc(p.road)}</div><div>${KIND[p.kind]}${p.place ? '. ' + esc(p.place) : ''}</div><div class="pp-m">${lapsed(p) ? 'Not recently confirmed. Last confirmed' : 'Confirmed'} ${when(p.updated_at)}</div>`).addTo(map);
  pop.on('close', () => { if (sel === id) { sel = null; render(); } });
  if (!fromMap) { map.easeTo({center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 14.5)}); if (phone()) wrap.scrollIntoView({block: 'start'}); }
}

// ---------------------------------------------------------------- placing: capture the tap before the map's own click handler sees it
let bar = null, from = null;
function startPlacing() {
  view = 'place'; err = ''; document.querySelectorAll('.maplibregl-popup').forEach(p => p.remove());
  document.body.classList.add('rc-placing');
  bar = document.createElement('div');
  bar.innerHTML = `<svg class="rc-cross" viewBox="0 0 34 34" aria-hidden="true"><path d="M17 1v12M17 21v12M1 17h12M21 17h12" stroke="#fff" stroke-width="5"/><path d="M17 1v12M17 21v12M1 17h12M21 17h12" stroke="#13263a" stroke-width="2.2"/></svg>
    <div class="rc-bar"><b>Tap the spot on the map</b><div class="rc-row"><button type="button" class="rc-btn go" data-a="center">Use the crosshair</button><button type="button" class="rc-btn" data-a="stop">Cancel</button></div></div>`;
  wrap.appendChild(bar);
  bar.querySelector('[data-a=center]').onclick = () => { const c = map.getCenter(); placed(c); };
  bar.querySelector('[data-a=stop]').onclick = () => { stopPlacing(); view = draft ? 'form' : 'list'; render(); reveal(); };
  if (phone()) wrap.scrollIntoView({block: 'start'});
  render();
}
function stopPlacing() { document.body.classList.remove('rc-placing'); if (bar) bar.remove(); bar = null; }
if (EOC) {
  const cc = map.getCanvasContainer();
  wrap.addEventListener('pointerdown', e => { from = [e.clientX, e.clientY]; }, true);
  wrap.addEventListener('click', e => {
    if (view !== 'place' || !cc.contains(e.target)) return;
    e.stopPropagation();
    if (from && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 8) return;             // that was a drag
    const r = cc.getBoundingClientRect(); placed(map.unproject([e.clientX - r.left, e.clientY - r.top]));
  }, true);
}
function placed(ll) {
  stopPlacing(); const road = nearestRoad(ll.lng, ll.lat);
  draft = draft ? Object.assign(draft, {lng: ll.lng, lat: ll.lat, road: road || draft.road}) : {kind: 'barricade', status: 'active', road, place: '', note: '', pub: true, hours: DEF, lng: ll.lng, lat: ll.lat};
  view = 'form'; render(); reveal();
  map.easeTo({center: [ll.lng, ll.lat], zoom: Math.max(map.getZoom(), 14)});
}
const reveal = () => { if (phone()) box.scrollIntoView({block: 'start'}); else document.getElementById('scroll').scrollTop = 0; };
function edit(p) {
  draft = Object.assign({}, p, {hours: undefined}); err = ''; view = 'form'; render(); reveal();
  map.easeTo({center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 14)});
}

// ---------------------------------------------------------------- saving
async function run(fn) {
  if (busy) return; busy = true; err = ''; box.querySelectorAll('.rc-btn').forEach(b => { b.disabled = true; });
  try { await fn(); } catch (e) {
    err = e.message;
    if (e.status === 401 && me) { me = null; err = 'Your sign-in ended. Sign in again. Your pin is still here.'; }
    if (e.status === 409 && e.pin) { if (draft) draft = Object.assign({}, e.pin, {hours: undefined}); err = e.message + ' The latest version is shown now.'; await load(); }
  }
  busy = false; render();
}
const put = (p, change) => call('/pins/' + p.id, 'PATCH', Object.assign({version: p.version}, change));
function toast(msg, back) {
  clearTimeout(toastT); document.querySelectorAll('.rc-toast').forEach(t => t.remove());
  const t = document.createElement('div'); t.className = 'rc-toast'; t.setAttribute('role', 'status'); t.textContent = msg; if (!back) t.style.paddingRight = '16px';
  if (back) { const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Undo'; b.onclick = () => { t.remove(); run(async () => { await back(); await load(); toast('Undone'); }); }; t.appendChild(b); }
  document.body.appendChild(t); toastT = setTimeout(() => t.remove(), 8000);
}
const done = async (msg, back) => { draft = null; sel = null; view = 'list'; await load(); toast(msg, back); };
const FIELDS = ['kind', 'status', 'road', 'place', 'note', 'pub', 'lng', 'lat'];
const pick = p => Object.fromEntries(FIELDS.map(k => [k, p[k]]));
// undo restores the old fields; the old timer is put back as the hours it had left
const revert = (old, cur) => () => put(cur, Object.assign(pick(old), {deleted: false, hours: old.expires_at == null ? 0 : Math.max(0.02, (old.expires_at - now()) / 3600e3)}));
const save = () => run(async () => {
  const old = draft.id && pins.find(p => p.id === draft.id), data = pick(draft); if (draft.hours !== undefined) data.hours = draft.hours;
  const cur = draft.id ? await put(draft, data) : await call('/pins', 'POST', data);
  await done(cur.pub ? 'Saved and on the public map' : 'Saved for the EOC only', old ? revert(old, cur) : () => put(cur, {deleted: true}));
});
const change = (p, what, msg) => run(async () => { const cur = await put(p, what); await done(msg, revert(p, cur)); });

// ---------------------------------------------------------------- panel
const item = (p, extra) => {
  const bits = [];
  if (EOC) {
    bits.push(`${KIND[p.kind]}, ${when(p.updated_at)}, ${esc(p.updated_by)}`);
    if (!p.pub) bits.push('Hidden from the public');
  } else bits.push(`${KIND[p.kind]}, ${lapsed(p) ? 'last ' : ''}confirmed ${when(p.updated_at)}`);
  let timer = '';
  if (EOC && !lapsed(p)) { const ms = p.expires_at == null ? null : p.expires_at - now(); timer = ms == null ? '<span>No timer</span>' : `<span class="${ms < SOON ? 'soon' : ''}">${ms < SOON ? 'Timer ends in ' + left(ms) : 'Timer ends ' + when(p.expires_at)}</span>`; }
  return `<div class="rc-item${p.id === sel ? ' on' : ''}${lapsed(p) ? ' lapsed' : ''}"><button type="button" class="rc-main" data-pin="${p.id}">${icon(p.kind, lapsed(p) ? OLD : undefined)}<span><b>${esc(p.road)}</b>${p.place ? `<span class="pl">${esc(p.place)}</span>` : ''}${bits.map(b => `<span>${b}</span>`).join('')}${timer}${EOC && p.note ? `<span class="nt">${esc(p.note)}</span>` : ''}</span></button>${extra || ''}</div>`;
};
const staleNote = () => failed && (!okAt || Date.now() - okAt > STALE) ? `<p class="rc-err" role="alert">${okAt ? `Closures have not updated since ${clock(okAt + skew)}. They may be out of date.` : 'Closures can\'t be loaded right now. Roads may be closed.'}</p>` : '';

function publicHTML() {
  // With nothing posted the section stays hidden: "no closures" could be read as "all roads are open".
  if (!ready || !pins.length) return staleNote();
  const act = pins.filter(p => !lapsed(p)), old = pins.filter(lapsed), n = act.length;
  return `<div class="rc-head"><h2>${n ? n + ' road closure' + (n > 1 ? 's' : '') : 'Road closures'}</h2>${updated ? `<span class="rc-sub">Updated ${when(updated)}</span>` : ''}</div>${staleNote()}
    <p class="rc-warn"><b>Never drive around a barricade.</b> A road that isn't listed can still be flooded.</p>
    ${n ? `<div class="rc-list">${act.map(p => item(p)).join('')}</div>` : ''}
    ${old.length ? `<h3>Not recently confirmed</h3><p class="rc-sub">Don't assume these are open.</p><div class="rc-list">${old.map(p => item(p)).join('')}</div>` : ''}`;
}
const loginHTML = () => `<form class="rc-form" data-f="login"><h2>EOC sign-in</h2>${err ? `<p class="rc-err" role="alert">${esc(err)}</p>` : ''}
  <label>Your name<input id="rcName" name="name" autocomplete="name" maxlength="40" required></label>
  <label>EOC code<input id="rcCode" name="code" type="password" autocomplete="current-password" required></label>
  <button class="rc-btn go">Sign in</button></form>`;
function listHTML() {
  const live = pins.filter(p => p.status === 'active'), out = live.filter(lapsed), act = live.filter(p => !lapsed(p)).sort((a, b) => b.updated_at - a.updated_at), re = pins.filter(p => p.status === 'reopened');
  const two = p => `<div class="rc-row"><button type="button" class="rc-btn" data-more="${p.id}">Still closed, ${span(DEF)} more</button><button type="button" class="rc-btn ok" data-open="${p.id}">Reopened</button></div>`;
  const soon = p => p.expires_at != null && p.expires_at - now() < SOON;
  return `<button type="button" class="rc-btn go rc-add" data-a="add">+ Add a pin</button>${err ? `<p class="rc-err" role="alert">${esc(err)}</p>` : ''}${staleNote()}
    ${out.length ? `<h2>Not recently confirmed</h2><p class="rc-sub">The timer ran out, so these are gray on the public map. Choose below, or they come off both maps ${HIDE} days after the timer ends.</p><div class="rc-list">${out.map(p => item(p, two(p))).join('')}</div>` : ''}
    <div class="rc-head"><h2>${act.length} active pin${act.length === 1 ? '' : 's'}</h2>${act.length ? '<span class="rc-sub">Tap one to edit</span>' : ''}</div>
    ${act.length ? `<div class="rc-list">${act.map(p => item(p, soon(p) ? two(p) : '')).join('')}</div>` : ''}
    ${re.length ? `<h3>Reopened this week</h3><div class="rc-list">${re.map(p => `<div class="rc-item"><button type="button" class="rc-main" data-pin="${p.id}"><span><b>${esc(p.road)}</b><span>Reopened ${when(p.updated_at)}, ${esc(p.updated_by)}</span></span></button></div>`).join('')}</div>` : ''}
    <div class="rc-head"><button type="button" class="rc-link" data-a="hist">${history ? 'Hide the log' : 'Show the log'}</button><span class="rc-sub">${esc(me)} <button type="button" class="rc-link" data-a="out" style="margin-left:8px">Sign out</button></span></div>
    ${history ? `<ul class="rc-hist">${history.map(e => `<li>${when(e.at)}: ${esc(e.who)} ${esc(e.action)} ${esc(e.road)}</li>`).join('') || '<li>Nothing yet</li>'}</ul>` : ''}`;
}
function formHTML() {
  const d = draft, re = d.status === 'reopened', cur = d.id && !re && !lapsed(d);
  const opts = (cur ? [['', d.expires_at == null ? 'No timer (as now)' : `${when(d.expires_at)} (as now)`]] : []).concat(hours().map(([h, t]) => [h, h ? (d.id ? t + ' from now' : t) : t]));
  const val = d.hours === undefined ? (cur ? '' : DEF) : d.hours;
  return `<form class="rc-form" data-f="pin"><h2>${d.id ? 'Edit pin' : 'New pin'}</h2>${err ? `<p class="rc-err" role="alert">${esc(err)}</p>` : ''}
    <div class="rc-lab" role="group" aria-label="What is there?">What is there?<div class="rc-kinds">${['barricade', 'closed'].map(k => `<button type="button" data-kind="${k}" aria-pressed="${d.kind === k}" style="--c:${COLOR[k]}">${icon(k)}${KIND[k]}</button>`).join('')}</div></div>
    <label>Road<input id="rcRoad" data-k="road" maxlength="80" autocomplete="off" placeholder="Type the road name" required value="${esc(d.road)}"></label>
    <label>Where on the road<input id="rcPlace" data-k="place" maxlength="120" autocomplete="off" placeholder="At the creek bridge" value="${esc(d.place)}"></label>
    ${re ? '' : `<label>Timer<select id="rcHours" data-k="hours">${opts.map(([v, t]) => `<option value="${v}"${v === val ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select><small>After this the public map says "not recently confirmed" until you confirm or reopen it. If nobody does, it comes off both maps ${HIDE} days later.</small></label>`}
    <label>Staff note<textarea id="rcNote" data-k="note" rows="2" maxlength="500">${esc(d.note)}</textarea><small>Only the EOC sees this.</small></label>
    <label class="chk"><input type="checkbox" id="rcPub" data-k="pub"${d.pub ? ' checked' : ''}>Show on the public map</label>
    <div class="rc-row"><button class="rc-btn go" style="flex:2 1 auto">Save pin</button><button type="button" class="rc-btn" data-a="cancel">Cancel</button></div>
    ${d.id ? `<div class="rc-row" style="border-top:1px solid var(--line);padding-top:14px"><button type="button" class="rc-btn ok" style="flex:1 1 100%" data-a="flip">${re ? 'Close this road again' : 'Mark road reopened'}</button><button type="button" class="rc-btn" data-a="move">Move pin</button><button type="button" class="rc-btn bad" data-a="del">Delete pin</button></div>` : ''}</form>`;
}
let shown = '';
function render() {
  const html = !EOC ? publicHTML() : !ready && !failed ? '<p class="rc-sub">Loading…</p>' : !me ? loginHTML() : view === 'form' ? formHTML() : view === 'place' ? '<h2>Tap the spot on the map</h2><p class="rc-sub">The road name fills in for you.</p>' : listHTML();
  if (html !== shown) {                                    // keep focus and typing when nothing changed
    const id = document.activeElement && box.contains(document.activeElement) && document.activeElement.id;
    const keep = !me && EOC && document.getElementById('rcName') ? [document.getElementById('rcName').value, document.getElementById('rcCode').value] : null;
    box.innerHTML = html; shown = html;
    if (keep && document.getElementById('rcName')) { document.getElementById('rcName').value = keep[0]; document.getElementById('rcCode').value = keep[1]; }
    if (id && document.getElementById(id)) document.getElementById(id).focus();
  } else box.querySelectorAll('.rc-btn').forEach(b => { b.disabled = false; });
  drawPins();
}
box.addEventListener('input', e => {
  const k = e.target.dataset.k; if (!k || !draft) return;
  draft[k] = k === 'pub' ? e.target.checked : k === 'hours' ? (e.target.value === '' ? undefined : +e.target.value) : e.target.value;
});
box.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.dataset.f === 'pin') return save();
  const name = document.getElementById('rcName').value, code = document.getElementById('rcCode').value;
  run(async () => { me = (await call('/login', 'POST', {name, code})).name; await load(); });
});
box.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || b.disabled) return; const d = b.dataset, find = id => pins.find(p => p.id === id);
  if (d.pin) return EOC ? edit(find(d.pin)) : select(d.pin);
  if (d.kind) { draft.kind = d.kind; return render(); }
  if (d.more) { const p = find(d.more); return change(p, {hours: DEF, confirm: true}, `${p.road} confirmed for ${span(DEF)} more`); }
  if (d.open) { const p = find(d.open); return change(p, {status: 'reopened'}, `${p.road} reopened`); }
  switch (d.a) {
    case 'add': draft = null; return startPlacing();
    case 'move': return startPlacing();
    case 'cancel': draft = null; view = 'list'; err = ''; render(); return reveal();
    case 'flip': { const p = find(draft.id) || draft, r = p.status === 'reopened'; return change(p, r ? {status: 'active', hours: DEF} : {status: 'reopened'}, r ? `${p.road} closed again` : `${p.road} reopened`); }
    case 'del': { const p = find(draft.id) || draft; return change(p, {deleted: true}, 'Pin deleted'); }
    case 'hist': if (history) { history = null; return render(); } return run(async () => { history = (await call('/history')).events; });
    case 'out': return run(async () => { await call('/logout', 'POST', {}); me = null; pins = []; history = null; });
  }
});

// ---------------------------------------------------------------- loading
async function load() {
  try {
    if (EOC && !me) { me = (await call('/me')).name; if (!me) { ready = true; failed = false; return; } }
    const j = await call(EOC ? '/pins' : '/public/pins');
    pins = j.pins.concat(j.unconfirmed || []); if (EOC) { DEF = j.default_hours; HIDE = j.hide_days; } updated = j.updated_at; skew = j.now - Date.now(); okAt = Date.now(); ready = true; failed = false;
    if (EOC && history && view === 'list') history = (await call('/history')).events;
  } catch (e) { failed = true; if (e.status === 401) { me = null; ready = true; if (draft) err = 'Your sign-in ended. Sign in again. Your pin is still here.'; } }
}
async function tick() { if (!busy && !document.hidden) { await load(); if (view !== 'place') render(); else drawPins(); } }
load().then(render); setInterval(tick, POLL); document.addEventListener('visibilitychange', tick);
})();
