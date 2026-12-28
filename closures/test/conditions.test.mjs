import test from 'node:test'; import assert from 'node:assert/strict'; import {collect} from '../conditions.js';
const AT = Date.parse('2026-12-24T18:00:00Z'), PIN = {lng: -75.4559, lat: 40.1532}, t = h => new Date(AT - h * 3600e3).toISOString();
const seen = [];
const answers = async url => {
  seen.push(url);
  if (url.includes('/stageflow')) return {observed: {data: [[13, 2], [4, 5], [1, 6.4], [0.5, -999], [-1, 99]].map(([h, s]) => ({validTime: t(h), primary: s, secondary: 1}))}, forecast: {issuedTime: t(3), data: [{validTime: t(-6), primary: 7, secondary: -999}]}};
  if (url.includes('usgs')) return {features: [[23, '0.50'], [5, '0.20'], [0.5, '0.10'], [0.2, null]].map(([h, v]) => ({properties: {time: t(h), value: v}}))};
  if (url.includes('/points/')) return {properties: {forecastGridData: 'https://api.weather.gov/gridpoints/PHI/1,2'}};
  // 1 in over the 12 hours around the pin time, then 0.5 in; the grid ends 60 hours out
  if (url.includes('/gridpoints/')) return {properties: {updateTime: t(9), quantitativePrecipitation: {values: [[6, 'PT12H', 25.4], [-6, 'PT6H', 12.7], [-12, 'P2D', 0]].map(([h, d, value]) => ({validTime: `${t(h)}/${d}`, value}))}}};
  if (url.includes('wpc_qpf')) return {results: [[11, 0, -168, 2], [21, -54, -66, 0.5], [14, -6, -12, 9]].map(([layerId, a, b, v]) => ({layerId, attributes: {'Start Time': t(a).slice(0, 19).replace('T', ' '), 'End Time': t(b).slice(0, 19).replace('T', ' '), QPF: String(v)}}))};
  if (url.includes('alerts')) return {features: [{properties: {event: 'Flood Watch', sent: t(8), expires: t(-9)}}]};
  throw new Error('unexpected ' + url);
};
const township = async () => ({gauges: {perk_arcola: {name: 'Arcola', datum_navd88: 80, latest: {t: t(1), stage: 6.47}, series: [[1, 2]]}}});
test('conditions are read at the time of the pin', async () => {
  const d = await collect(PIN, AT, township, answers, 0); assert.deepEqual(d.missing, []);
  const g = d.rivers.GRAP1; assert.equal(g.stage_ft, 6.4); assert.equal(g.stage_ft_3h_before, 5); assert.equal(g.stage_ft_12h_before, 2); assert.deepEqual(g.forecast, [{at: t(-6), stage_ft: 7, flow_kcfs: null}]);
  const r = d.rain_fallen['01473000']; assert.deepEqual([r.in_1h, r.in_6h, r.in_24h], [0.1, 0.3, 0.8]);
  // half of the block under way, then the later blocks; past the grid's end only the rest of the WPC block counts
  const f = d.rain_forecast.next; assert.deepEqual([f.in_6h, f.in_24h, f.in_72h], [0.5, 1, 1.25]); assert.equal(f.wpc_from, t(-60)); assert.equal(f.covered_to, t(-72));
  assert.equal(d.alerts.active[0].event, 'Flood Watch'); assert.equal(d.township_gauges.latest.perk_arcola.stage_ft, 6.47);
  assert.ok(seen.some(u => u.includes('wpc_qpf') && decodeURIComponent(u).includes('-75.4559,40.1532')));
});
test('one source being down does not lose the rest, and a brief failure is retried', async () => {
  let n = 0;
  const d = await collect(PIN, AT, township, async url => { if (url.includes('usgs')) throw new Error('HTTP 503'); if (url.includes('alerts') && !n++) throw new Error('blip'); return answers(url); }, 0);
  assert.equal(d.missing.length, 3); assert.ok(d.missing.every(m => m.startsWith('rain_fallen.') && m.includes('503'))); assert.equal(d.rivers.PTNP1.stage_ft, 6.4); assert.equal(d.alerts.active.length, 1);
});
