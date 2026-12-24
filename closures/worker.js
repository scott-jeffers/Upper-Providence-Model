// Road closure pins: a small API over D1. The map itself is served as static files next to it.
//   Public:  GET /api/public/pins              active pins marked public, without staff notes or names
//            GET /api/public/township-gauges   latest readings from the township's river gauges, read every 15 minutes
//   Staff:   POST /api/login, POST /api/logout, GET /api/me
//            GET /api/pins, POST /api/pins, PATCH /api/pins/:id, GET /api/history
import {record, RECORD_ON} from './conditions.js';
import {townshipGauges, updateGauges} from './gauges.js';
const SESSION_HOURS = 12, MAX_FAILS = 8, FAIL_WINDOW = 15 * 60e3, COOKIE = '__Host-eoc';
const AREA = {w: -75.7, e: -75.3, s: 40.0, n: 40.35};       // pins must fall around the township
const REOPENED_KEEP = 7 * 86400e3;                          // staff list shows reopened roads for a week
// The two defaults to change if the township wants something else. The EOC page picks them up from here.
const DEFAULT_HOURS = 24;                                   // a new pin's timer. Past it, the pin shows as "not recently confirmed"
const HIDE_DAYS = 7;                                        // days after the timer runs out that an untouched pin leaves both maps. It stays in the database
const MAX_HOURS = 168, HIDE_AFTER = HIDE_DAYS * 86400e3;    // longest timer staff can choose; 0 hours = no timer, so it never hides

const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const unhex = s => new Uint8Array((s.match(/../g) || []).map(x => parseInt(x, 16)));
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers}});
class Fail extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }

function same(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }

// stored as "salt:hash", PBKDF2-SHA256 (see closures/README.md for changing the code)
export async function hashCode(code, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt: unhex(saltHex), iterations: 100000}, key, 256));
}
const config = (env, key) => env.DB.prepare('SELECT value FROM config WHERE key = ?').bind(key).first('value');
async function sessionKey(env) {
  let secret = await config(env, 'session_secret');
  if (!secret) {
    await env.DB.prepare("INSERT OR IGNORE INTO config (key, value) VALUES ('session_secret', ?)").bind(hex(crypto.getRandomValues(new Uint8Array(32)))).run();
    secret = await config(env, 'session_secret');
  }
  return crypto.subtle.importKey('raw', unhex(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
}
const sign = async (env, text) => hex(await crypto.subtle.sign('HMAC', await sessionKey(env), enc.encode(text)));
// the code's own salt is part of the signature, so changing the EOC code signs everyone out
const stamp = async env => String(await config(env, 'eoc_code') || '').split(':')[0];

async function whoIs(req, env) {
  const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|; )' + COOKIE + '=([^;]+)')); if (!m) return null;
  const [body, mac] = m[1].split('.'); if (!body || !mac) return null;
  if (!same(mac, await sign(env, body + '|' + await stamp(env)))) return null;
  try { const s = JSON.parse(decodeURIComponent(body)); return s.exp > Date.now() ? s.name : null; } catch { return null; }
}

const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
async function body(req) {
  if (!(req.headers.get('content-type') || '').startsWith('application/json')) throw new Fail(415, 'Send JSON.');
  const raw = await req.text(); if (raw.length > 8000) throw new Fail(413, 'That is too long.');
  let o; try { o = JSON.parse(raw); } catch { throw new Fail(400, 'That could not be read.'); }
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Fail(400, 'That could not be read.');
  return o;
}
function clean(o) {
  const p = {kind: o.kind, status: o.status ?? 'active', road: text(o.road, 80), place: text(o.place, 120), note: text(o.note, 500), pub: o.pub ? 1 : 0, lng: o.lng, lat: o.lat, deleted: o.deleted ? 1 : 0};
  if (!['barricade', 'closed'].includes(p.kind)) throw new Fail(400, 'Choose what is there.');
  if (!['active', 'reopened'].includes(p.status)) throw new Fail(400, 'Unknown status.');
  if (!p.road) throw new Fail(400, 'Enter the road name.');
  if (typeof p.lng !== 'number' || typeof p.lat !== 'number' || !(p.lng > AREA.w && p.lng < AREA.e && p.lat > AREA.s && p.lat < AREA.n)) throw new Fail(400, 'That spot is outside the map area.');
  return p;
}
function expiry(o, now, fallback) {
  if (o.hours === undefined) return fallback;
  if (typeof o.hours !== 'number' || !(o.hours >= 0 && o.hours <= MAX_HOURS)) throw new Fail(400, 'Choose a timer.');
  return o.hours === 0 ? null : now + Math.round(o.hours * 3600e3);
}
const out = r => ({...r, pub: !!r.pub, deleted: !!r.deleted});
const event = (env, id, at, who, action, p) => env.DB.prepare('INSERT INTO events (pin_id, at, who, action, snapshot) SELECT ?, ?, ?, ?, ? WHERE changes() > 0').bind(id, at, who, action, JSON.stringify(p));

async function login(req, env) {
  const o = await body(req), name = text(o.name, 40), ip = req.headers.get('cf-connecting-ip') || 'local', now = Date.now();
  if (!name) throw new Fail(400, 'Enter your name.');
  const fails = await env.DB.prepare('SELECT COUNT(*) AS n FROM attempts WHERE ip = ? AND at > ?').bind(ip, now - FAIL_WINDOW).first('n');
  if (fails >= MAX_FAILS) throw new Fail(429, 'Too many tries. Wait 15 minutes and try again.');
  const [salt, want] = String(await config(env, 'eoc_code') || '').split(':');
  if (!want) throw new Fail(503, 'Sign-in is not set up yet.');
  if (!same(await hashCode(text(o.code, 100), salt), want)) {
    await env.DB.batch([env.DB.prepare('INSERT INTO attempts (ip, at) VALUES (?, ?)').bind(ip, now), env.DB.prepare('DELETE FROM attempts WHERE at < ?').bind(now - FAIL_WINDOW)]);
    throw new Fail(401, 'That EOC code is not right.');
  }
  const b = encodeURIComponent(JSON.stringify({name, exp: now + SESSION_HOURS * 3600e3}));
  return json({name}, 200, {'set-cookie': `${COOKIE}=${b}.${await sign(env, b + '|' + salt)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}`});
}

async function api(req, env, url, ctx) {
  const path = url.pathname, method = req.method, now = Date.now();
  if (path === '/api/public/pins' && method === 'GET') {
    const [pins, lapsed, last] = await env.DB.batch([
      env.DB.prepare("SELECT id, kind, road, place, lng, lat, updated_at, expires_at FROM pins WHERE status = 'active' AND pub = 1 AND deleted = 0 AND (expires_at IS NULL OR expires_at > ?) ORDER BY updated_at DESC").bind(now),
      env.DB.prepare("SELECT id, kind, road, place, lng, lat, updated_at, expires_at FROM pins WHERE status = 'active' AND pub = 1 AND deleted = 0 AND expires_at <= ? AND expires_at > ? ORDER BY expires_at DESC").bind(now, now - HIDE_AFTER),
      env.DB.prepare('SELECT MAX(updated_at) AS t FROM pins WHERE pub = 1')]);
    // the live map is on another address, so any site may read this public list
    return json({now, updated_at: last.results[0].t, pins: pins.results, unconfirmed: lapsed.results}, 200, {'access-control-allow-origin': '*'});
  }
  if (path === '/api/public/township-gauges' && method === 'GET') return json(await townshipGauges(env), 200, {'access-control-allow-origin': '*', 'cache-control': 'public, max-age=60'});
  if (method !== 'GET' && req.headers.get('origin') !== url.origin) throw new Fail(403, 'Open the EOC page itself to make changes.');
  if (path === '/api/login' && method === 'POST') return login(req, env);
  if (path === '/api/logout' && method === 'POST') return json({ok: true}, 200, {'set-cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`});

  const who = await whoIs(req, env);
  if (path === '/api/me' && method === 'GET') return json({name: who});
  if (!who) throw new Fail(401, 'Sign in to the EOC.');

  if (path === '/api/pins' && method === 'GET') {
    const r = await env.DB.prepare("SELECT * FROM pins WHERE deleted = 0 AND ((status = 'active' AND (expires_at IS NULL OR expires_at > ?)) OR (status = 'reopened' AND updated_at > ?)) ORDER BY updated_at DESC").bind(now - HIDE_AFTER, now - REOPENED_KEEP).all();
    return json({now, default_hours: DEFAULT_HOURS, hide_days: HIDE_DAYS, pins: r.results.map(out)});
  }
  if (path === '/api/pins' && method === 'POST') {
    const o = await body(req), p = clean(o), id = crypto.randomUUID();
    p.expires_at = expiry(o, now, now + DEFAULT_HOURS * 3600e3);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO pins (id, kind, status, road, place, note, pub, lng, lat, expires_at, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(id, p.kind, 'active', p.road, p.place, p.note, p.pub, p.lng, p.lat, p.expires_at, now, now, who),
      event(env, id, now, who, 'added', p)]);
    ctx.waitUntil(record(env, id, now, 'added', p));
    return json(out(await env.DB.prepare('SELECT * FROM pins WHERE id = ?').bind(id).first()), 201);
  }
  const m = path.match(/^\/api\/pins\/([0-9a-f-]{36})$/);
  if (m && method === 'PATCH') {
    const old = await env.DB.prepare('SELECT * FROM pins WHERE id = ?').bind(m[1]).first(); if (!old) throw new Fail(404, 'That pin no longer exists.');
    const o = await body(req), p = clean({...old, ...o});
    // closing a road again starts a fresh timer unless one was chosen
    p.expires_at = expiry(o, now, old.status === 'reopened' && p.status === 'active' ? now + DEFAULT_HOURS * 3600e3 : old.expires_at);
    const action = p.deleted !== old.deleted ? (p.deleted ? 'deleted' : 'restored') : p.status !== old.status ? (p.status === 'reopened' ? 'reopened' : 'closed again') : p.lng !== old.lng || p.lat !== old.lat ? 'moved' : o.confirm ? 'confirmed' : 'edited';
    // the version check stops one person's save from silently replacing another's
    const [r] = await env.DB.batch([
      env.DB.prepare('UPDATE pins SET kind = ?, status = ?, road = ?, place = ?, note = ?, pub = ?, lng = ?, lat = ?, expires_at = ?, deleted = ?, updated_at = ?, updated_by = ?, version = version + 1 WHERE id = ? AND version = ?').bind(p.kind, p.status, p.road, p.place, p.note, p.pub, p.lng, p.lat, p.expires_at, p.deleted, now, who, m[1], Number(o.version) || 0),
      event(env, m[1], now, who, action, p)]);
    const cur = out(await env.DB.prepare('SELECT * FROM pins WHERE id = ?').bind(m[1]).first());
    if (!r.meta.changes) throw new Fail(409, `${cur.updated_by} changed this pin while you had it open.`, {pin: cur});
    if (RECORD_ON.includes(action)) ctx.waitUntil(record(env, m[1], now, action, p));
    return json(cur);
  }
  if (path === '/api/history' && method === 'GET') {
    const r = await env.DB.prepare('SELECT at, who, action, snapshot FROM events ORDER BY id DESC LIMIT 200').all();
    return json({events: r.results.map(e => ({at: e.at, who: e.who, action: e.action, road: JSON.parse(e.snapshot).road}))});
  }
  throw new Fail(404, 'Not found.');
}

export default {
  async scheduled(event, env) { await updateGauges(env); },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try { return await api(req, env, url, ctx); }
    catch (e) {
      if (e instanceof Fail) return json({error: e.message, ...e.extra}, e.status);
      console.error(e); return json({error: 'Something went wrong. Try again.'}, 500);
    }
  }
};
