import test from 'node:test'; import assert from 'node:assert/strict'; import {readGauges, townshipGauges} from '../gauges.js';
const T = Date.parse('2026-12-24T14:46:00Z'), H = 3600e3;
// Konect's chart times are off by the station's UTC offset (5 h in winter)
const konect = async () => async path => path.startsWith('Chart') ? [[T - 5 * H, '6.4694'], [T - 7 * H, 6.1], [T - 6 * H, null]] : ['2026-12-24T09:46:00-05:00', 6.469, 86.599];
test('readings are sorted, moved to true time and given a datum', async () => {
  const {data, errors} = await readGauges(null, T, konect); assert.deepEqual(errors, []);
  const g = data.gauges.perk_arcola; assert.deepEqual(g.series, [[T - 2 * H, 6.1], [T, 6.469]]); assert.deepEqual(g.latest, {t: '2026-12-24T14:46:00Z', stage: 6.469}); assert.equal(g.datum_navd88, 80.13);
});
test('a gauge that fails keeps its last good readings', async () => {
  const old = {gauges: {perk_arcola: {name: 'old'}, schuyl_rt29: {name: 'old'}}};
  const {data, errors} = await readGauges(old, T, async () => async (path, b) => { if (path.includes('256cf58e')) throw new Error('down'); return (await konect())(path, b); });
  assert.equal(errors.length, 1); assert.equal(data.gauges.perk_arcola.name, 'old'); assert.equal(data.gauges.schuyl_rt29.latest.stage, 6.469);
});
const env = row => ({DB: {prepare: () => ({first: async () => row})}}), set = h => ({gauges: {a: {latest: {t: new Date(T - h * H).toISOString()}}}});
const backup = h => async () => new Response(JSON.stringify(set(h)));
test('the backup copy is used only when ours has stopped and the backup is newer', async () => {
  const mine = {ok_at: T - 10 * 60e3, data: JSON.stringify(set(1))}, stopped = {...mine, ok_at: T - H};
  assert.deepEqual(await townshipGauges(env(mine), T, backup(0)), set(1)); assert.deepEqual(await townshipGauges(env(stopped), T, backup(0)), set(0)); assert.deepEqual(await townshipGauges(env(stopped), T, backup(4)), set(1));
  assert.deepEqual(await townshipGauges(env(stopped), T, async () => { throw new Error('down'); }), set(1)); assert.deepEqual(await townshipGauges(env(null), T, backup(3)), set(3));
});
