// Reads the township's two Konect river gauges on a Cloudflare timer (see "triggers" in wrangler.jsonc) and keeps the latest copy in D1.
// GitHub's own timer only ran every 4 to 8 hours, so tools/fetch_township_gauges.py is now the backup. Both write the same format.
// Konect needs the public kiosk's session cookie and does not allow calls from a browser, so the map reads this copy.
const KIOSK = 'https://app.konectgds.com/kiosk/6ebf60c4-45aa-4e71-9908-1d0b3754d321', API = 'https://app.konectgds.com/api/';
const BACKUP = 'https://upper-providence.flood-atlas.com/Dashboard/data/live/township_gauges.json';
const GAUGES = {
  perk_arcola: {name: 'Perkiomen Creek at Arcola Road Bridge', table: '256cf58e-311f-4ad3-9060-3830416fdc69', lat: 40.153181, lon: -75.455894},
  schuyl_rt29: {name: 'Schuylkill River at Rt. 29 Bridge', table: 'aef9373e-d2f0-49a6-91ea-11df43b0b596', lat: 40.135619, lon: -75.508225}
};
const AGENT = {'user-agent': 'flood-gauge-reader'}, ISO = 'yyyy-MM-ddTHH:mm:ssK', TIMEOUT = 20000, STALE = 40 * 60e3;
const utc = ms => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z'), r3 = v => Math.round(v * 1000) / 1000;
const isNum = v => v != null && v !== '' && Number.isFinite(+v);

async function openKiosk() {                                // follows redirects by hand so that a cookie set on the way is kept
  const jar = new Map(); let url = KIOSK;
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  for (let hop = 0; hop < 6; hop++) {
    const r = await fetch(url, {redirect: 'manual', headers: {...AGENT, cookie: cookie()}, signal: AbortSignal.timeout(TIMEOUT)});
    for (const c of r.headers.getSetCookie()) { const [pair] = c.split(';'), i = pair.indexOf('='); jar.set(pair.slice(0, i).trim(), pair.slice(i + 1)); }
    await r.body?.cancel();
    const to = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && to) { const next = new URL(to, url); if (next.host !== new URL(KIOSK).host) throw new Error('kiosk moved to ' + next.host); url = next.href; continue; }
    if (!r.ok) throw new Error('kiosk HTTP ' + r.status);
    return async (path, body) => {
      const a = await fetch(API + path, {method: 'POST', headers: {...AGENT, 'content-type': 'application/json', cookie: cookie()}, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT)});
      if (!a.ok) throw new Error(`${path.split('/')[0]} HTTP ${a.status}`); return a.json();
    };
  }
  throw new Error('kiosk redirects too often');
}
export async function readGauges(old, now = Date.now(), open = openKiosk) {
  const post = await open(), out = {source: KIOSK, fetched_utc: utc(now), gauges: {}}, errors = [];
  await Promise.all(Object.entries(GAUGES).map(async ([k, g]) => {
    try {
      const [chart, last] = await Promise.all([
        post('ChartData/' + g.table, {widgetType: 'line-chart', select: ['timestamputc', 'Stage'], utcOffset: 0, top: 24 * 7}),
        post('GaugeData/' + g.table, {select: ['timestamp', 'Stage', 'Elevation'], top: 1, datetimeFormat: ISO})]);
      let rows = chart.filter(([t, v]) => isNum(t) && isNum(v)).map(([t, v]) => [+t, r3(+v)]).sort((a, b) => a[0] - b[0]);
      if (!rows.length) throw new Error('no readings');
      // ChartData times carry the station's local-time offset; re-anchor them to the true time of the latest reading that GaugeData reports
      const shift = Date.parse(last?.[0]) - rows.at(-1)[0];
      if (Math.abs(shift) <= 14 * 3600e3 && shift % 1800e3 === 0) rows = rows.map(([t, v]) => [t + shift, v]);
      const [t, stage] = rows.at(-1), rec = {name: g.name, lat: g.lat, lon: g.lon, param: 'Stage', units: 'ft (gauge datum)', series: rows, latest: {t: utc(t), stage}};
      // water-surface elevation (NAVD88) from the same logger gives the gauge datum
      if (isNum(last?.[1]) && isNum(last?.[2])) { rec.elevation_navd88 = r3(+last[2]); rec.datum_navd88 = r3(+last[2] - +last[1]); }
      out.gauges[k] = rec;
    } catch (e) { errors.push(`${k}: ${String(e.message || e).slice(0, 120)}`); if (old?.gauges?.[k]) out.gauges[k] = old.gauges[k]; }   // keep the last good copy
  }));
  return {data: out, errors};
}

const saved = env => env.DB.prepare('SELECT ok_at, data FROM township_gauges WHERE id = 1').first();
export async function updateGauges(env, now = Date.now()) {
  const row = await saved(env), old = row?.data ? JSON.parse(row.data) : null; let data = old, errors;
  try { ({data, errors} = await readGauges(old, now)); } catch (e) { errors = [String(e.message || e).slice(0, 200)]; }
  if (errors.length) console.error('township gauges', errors);
  await env.DB.prepare('INSERT INTO township_gauges (id, tried_at, ok_at, data, error) VALUES (1, ?1, ?2, ?3, ?4) ON CONFLICT (id) DO UPDATE SET tried_at = ?1, ok_at = ?2, data = ?3, error = ?4')
    .bind(now, errors.length ? row?.ok_at ?? null : now, data ? JSON.stringify(data) : null, errors.join('; ') || null).run();
}
const newest = d => Math.max(0, ...Object.values(d?.gauges || {}).map(g => Date.parse(g.latest?.t) || 0));
export async function townshipGauges(env, now = Date.now(), get = fetch) {
  const row = await saved(env).catch(() => null), mine = row?.data ? JSON.parse(row.data) : null;
  if (mine && now - row.ok_at < STALE) return mine;
  try { const r = await get(BACKUP, {signal: AbortSignal.timeout(8000)}); if (r.ok) { const b = await r.json(); if (!mine || newest(b) > newest(mine)) return b; } } catch { /* use our own copy, even if old: the map shows each reading's age */ }
  if (!mine) throw new Error('no township gauge readings');
  return mine;
}
