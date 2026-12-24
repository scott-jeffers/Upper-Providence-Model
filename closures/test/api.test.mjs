// Runs the API against a real local D1 (wrangler's test server).
import test from 'node:test'; import assert from 'node:assert/strict'; import {readFileSync} from 'node:fs';
import {createTestHarness} from 'wrangler'; import {hashCode} from '../worker.js';
const O = 'https://pins.test', SALT = '00112233445566778899aabbccddeeff';
const mf = createTestHarness({workers: [{configPath: new URL('../wrangler.jsonc', import.meta.url)}]}); await mf.listen();
const db = (await mf.getWorker().getEnv()).DB;
for (const s of readFileSync(new URL('../schema.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '').split(';')) if (s.trim()) await db.prepare(s).run();
await db.prepare("INSERT INTO config VALUES ('eoc_code', ?)").bind(SALT + ':' + await hashCode('right code', SALT)).run();
let cookie = '';
const go = async (path, method = 'GET', data, h = {}) => { const r = await mf.fetch(O + '/api' + path, {method, headers: {origin: O, cookie, ...(data ? {'content-type': 'application/json'} : {}), ...h}, body: data && JSON.stringify(data)}); return {s: r.status, j: await r.json(), c: r.headers.get('set-cookie')}; };
const P = {kind: 'closed', road: 'Arcola Road', place: 'At the bridge', note: 'crew on site', pub: true, lng: -75.4559, lat: 40.1532};
test.after(() => mf.close());

test('staff routes need a sign-in', async () => {
  assert.equal((await go('/pins')).s, 401); assert.equal((await go('/pins', 'POST', P)).s, 401); assert.equal((await go('/history')).s, 401);
  assert.equal((await go('/pins', 'GET', null, {cookie: '__Host-eoc=' + encodeURIComponent(JSON.stringify({name: 'x', exp: 9e15})) + '.deadbeef'})).s, 401);
});
test('sign-in checks the code and sets a protected cookie', async () => {
  assert.equal((await go('/login', 'POST', {name: 'Pat', code: 'wrong'})).s, 401);
  assert.equal((await go('/login', 'POST', {name: 'Pat', code: 'right code'}, {origin: 'https://evil.test'})).s, 403);
  const r = await go('/login', 'POST', {name: 'Pat', code: 'right code'}); assert.equal(r.s, 200);
  for (const w of ['HttpOnly', 'Secure', 'SameSite=Strict']) assert.ok(r.c.includes(w)); cookie = r.c.split(';')[0];
  assert.equal((await go('/me')).j.name, 'Pat');
});
test('only the public list can be read from another site', async () => {
  const acao = async path => (await mf.fetch(O + '/api' + path, {headers: {origin: 'https://upper-providence.flood-atlas.com', cookie}})).headers.get('access-control-allow-origin');
  assert.equal(await acao('/public/pins'), '*'); assert.equal(await acao('/pins'), null); assert.equal(await acao('/me'), null);
});
test('a new pin gets a 24-hour timer and the public never sees notes or names', async () => {
  const r = await go('/pins', 'POST', P); assert.equal(r.s, 201); assert.ok(Math.abs(r.j.expires_at - Date.now() - 24 * 3600e3) < 5000);
  const pub = (await go('/public/pins', 'GET', null, {cookie: ''})).j; assert.equal(pub.pins.length, 1);
  assert.deepEqual(Object.keys(pub.pins[0]).sort(), ['expires_at', 'id', 'kind', 'lat', 'lng', 'place', 'road', 'updated_at']);
  const hid = await go('/pins', 'POST', {...P, pub: false, hours: 0}); assert.equal(hid.j.expires_at, null);
  assert.equal((await go('/public/pins')).j.pins.length, 1);
});
test('a lapsed pin stays public as unconfirmed until staff confirm or reopen it', async () => {
  let p = (await go('/pins')).j.pins.find(q => q.pub); await db.prepare('UPDATE pins SET expires_at = ? WHERE id = ?').bind(Date.now() - 6.9 * 86400e3, p.id).run();
  let pub = (await go('/public/pins')).j; assert.equal(pub.pins.length, 0); assert.equal(pub.unconfirmed.length, 1);
  p = (await go('/pins/' + p.id, 'PATCH', {version: p.version, hours: 24, confirm: true})).j; pub = (await go('/public/pins')).j; assert.equal(pub.pins.length, 1);
  p = (await go('/pins/' + p.id, 'PATCH', {version: p.version, status: 'reopened'})).j; pub = (await go('/public/pins')).j; assert.equal(pub.pins.length + pub.unconfirmed.length, 0);
  p = (await go('/pins/' + p.id, 'PATCH', {version: p.version, status: 'active'})).j; assert.ok(p.expires_at > Date.now() + 23 * 3600e3);
});
test('a stale edit is refused, and delete can be undone', async () => {
  let p = (await go('/pins')).j.pins.find(q => q.pub); const ok = await go('/pins/' + p.id, 'PATCH', {version: p.version, place: 'East side'}); assert.equal(ok.s, 200);
  const old = await go('/pins/' + p.id, 'PATCH', {version: p.version, place: 'West side'}); assert.equal(old.s, 409); assert.equal(old.j.pin.place, 'East side');
  p = (await go('/pins/' + p.id, 'PATCH', {version: ok.j.version, deleted: true})).j; assert.equal((await go('/public/pins')).j.pins.length, 0);
  assert.equal((await go('/pins/' + p.id, 'PATCH', {version: p.version, deleted: false})).s, 200); assert.equal((await go('/public/pins')).j.pins.length, 1);
  const log = (await go('/history')).j.events.map(e => e.action); assert.deepEqual(log.slice(0, 3), ['restored', 'deleted', 'edited']); assert.equal(log.filter(a => a === 'edited').length, 1);
});
test('a pin nobody updates leaves both maps 7 days after its timer, but is kept', async () => {
  const p = (await go('/pins', 'POST', {...P, road: 'Forgotten Road'})).j, never = (await go('/pins', 'POST', {...P, road: 'No Timer Road', hours: 0})).j;
  await db.prepare('UPDATE pins SET expires_at = ? WHERE id = ?').bind(Date.now() - 7.01 * 86400e3, p.id).run(); await db.prepare('UPDATE pins SET updated_at = 1 WHERE id = ?').bind(never.id).run();
  const pub = (await go('/public/pins')).j, staff = (await go('/pins')).j; assert.equal(staff.default_hours, 24); assert.equal(staff.hide_days, 7);
  for (const list of [pub.pins.concat(pub.unconfirmed), staff.pins]) { assert.ok(!list.some(q => q.id === p.id)); assert.ok(list.some(q => q.id === never.id)); }
  assert.equal((await db.prepare('SELECT deleted, status FROM pins WHERE id = ?').bind(p.id).first()).deleted, 0); assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM events WHERE pin_id = ?').bind(p.id).first()).n, 1);
  for (const id of [p.id, never.id]) await db.prepare('UPDATE pins SET pub = 0 WHERE id = ?').bind(id).run();
});
test('township gauges are served to the live map', async () => {
  const data = {gauges: {perk_arcola: {name: 'Arcola', latest: {t: new Date().toISOString(), stage: 7.1}}}};
  await db.prepare('INSERT INTO township_gauges (id, tried_at, ok_at, data) VALUES (1, ?1, ?1, ?2)').bind(Date.now(), JSON.stringify(data)).run();
  const r = await mf.fetch(O + '/api/public/township-gauges?t=1'); assert.equal(r.headers.get('access-control-allow-origin'), '*'); assert.deepEqual(await r.json(), data);
});
test('conditions are saved for closures and reopenings, not for edits, even when sources are down', async () => {
  let rows; for (let i = 0; i < 60; i++) { rows = (await db.prepare('SELECT c.action, c.data, e.id FROM conditions c LEFT JOIN events e ON e.pin_id = c.pin_id AND e.at = c.at ORDER BY c.at').all()).results; if (rows.length >= 7) break; await new Promise(r => setTimeout(r, 500)); }
  assert.deepEqual(rows.map(r => r.action).sort(), ['added', 'added', 'added', 'added', 'closed again', 'confirmed', 'reopened']);
  for (const r of rows) { assert.ok(r.id); assert.ok(Array.isArray(JSON.parse(r.data).missing)); }
});
test('bad input is refused', async () => {
  for (const x of [{road: ' '}, {kind: 'x'}, {lng: 0}, {lat: '40.15'}, {hours: -1}, {hours: 9999}, {hours: 'a'}]) assert.equal((await go('/pins', 'POST', {...P, ...x})).s, 400, JSON.stringify(x));
  assert.equal((await go('/pins', 'POST', P, {'content-type': 'text/plain'})).s, 415);
});
test('guessing the code is limited', async () => {
  let s; for (let i = 0; i < 9; i++) s = (await go('/login', 'POST', {name: 'x', code: 'no' + i})).s; assert.equal(s, 429);
  assert.equal((await go('/login', 'POST', {name: 'Pat', code: 'right code'})).s, 429);
});
