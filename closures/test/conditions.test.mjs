import test from 'node:test'; import assert from 'node:assert/strict'; import {collect} from '../conditions.js';
const AT = Date.parse('2026-12-24T18:00:00Z'), PIN = {lng: -75.4559, lat: 40.1532}, t = h => new Date(AT - h * 3600e3).toISOString();
const seen = [];
const answers = async url => {
  seen.push(url);
  if (url.includes('/stageflow')) return {observed: {data: [[13, 2], [4, 5], [1, 6.4], [0.5, -999], [-1, 99]].map(([h, s]) => ({validTime: t(h), primary: s, secondary: 1}))}, forecast: {issuedTime: t(3), data: [{validTime: t(-6), primary: 7, secondary: -999}]}};
  if (url.includes('usgs')) return {features: [[23, '0.50'], [5, '0.20'], [0.5, '0.10'], [0.2, null]].map(([h, v]) => ({properties: {time: t(h), value: v}}))};
  if (url.includes('wpc_qpf')) return url.includes('/7/') ? {features: []} : {features: [{attributes: {qpf: 0.5, issue_time: 'x'}}, {attributes: {qpf: 0.75, issue_time: 'x'}}]};
  if (url.includes('alerts')) return {features: [{properties: {event: 'Flood Watch', sent: t(8), expires: t(-9)}}]};
  throw new Error('unexpected ' + url);
};
const township = async () => ({gauges: {perk_arcola: {name: 'Arcola', datum_navd88: 80, latest: {t: t(1), stage: 6.47}, series: [[1, 2]]}}});
test('conditions are read at the time of the pin', async () => {
  const d = await collect(PIN, AT, township, answers, 0); assert.deepEqual(d.missing, []);
  const g = d.rivers.GRAP1; assert.equal(g.stage_ft, 6.4); assert.equal(g.stage_ft_3h_before, 5); assert.equal(g.stage_ft_12h_before, 2); assert.deepEqual(g.forecast, [{at: t(-6), stage_ft: 7, flow_kcfs: null}]);
  const r = d.rain_fallen['01473000']; assert.deepEqual([r.in_1h, r.in_6h, r.in_24h], [0.1, 0.3, 0.8]);
  assert.equal(d.rain_forecast.in_next_6h.inches, 0); assert.equal(d.rain_forecast.in_next_24h.inches, 0.75);
  assert.equal(d.alerts.active[0].event, 'Flood Watch'); assert.equal(d.township_gauges.latest.perk_arcola.stage_ft, 6.47);
  assert.ok(seen.some(u => u.includes('wpc_qpf') && decodeURIComponent(u).includes('-75.4559,40.1532')));
});
test('one source being down does not lose the rest, and a brief failure is retried', async () => {
  let n = 0;
  const d = await collect(PIN, AT, township, async url => { if (url.includes('usgs')) throw new Error('HTTP 503'); if (url.includes('alerts') && !n++) throw new Error('blip'); return answers(url); }, 0);
  assert.equal(d.missing.length, 3); assert.ok(d.missing.every(m => m.startsWith('rain_fallen.') && m.includes('503'))); assert.equal(d.rivers.PTNP1.stage_ft, 6.4); assert.equal(d.alerts.active.length, 1);
});
