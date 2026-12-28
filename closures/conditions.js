// Records river, rain and forecast conditions at the moment a pin changes, to compare closures with conditions later.
// It runs after staff already have their answer, so a slow or missing source never holds up or fails a save.
// Each source is saved on its own: one that can't be reached is listed in "missing" and the rest are kept.
import {townshipGauges} from './gauges.js';
const NWPS = 'https://api.water.noaa.gov/nwps/v1/gauges/', USGS = 'https://api.waterdata.usgs.gov/ogcapi/v0/collections/continuous/items?';
const QPF = 'https://mapservices.weather.noaa.gov/vector/rest/services/precip/wpc_qpf/MapServer/';
const RIVERS = {PTNP1: 'Schuylkill River at Pottstown', GRAP1: 'Perkiomen Creek at Graterford'};
const RAIN = {'01472000': 'Pottstown', '01473000': 'Graterford', '01473500': 'Norristown'};
const HOUR = 3600e3, TIMEOUT = 8000, RETRY_AFTER = 3000;
export const RECORD_ON = ['added', 'confirmed', 'closed again', 'reopened'];

const good = v => typeof v === 'number' && v > -900 ? v : null;     // NWS writes -999 and -9999 for "no reading"
const iso = t => new Date(t).toISOString();

// The NWS local forecast grid gives amounts for about 3 days. The WPC national map's 6-hour blocks fill in past its end.
// WPC amounts are map steps (0.10, 0.25, 0.50...), so "wpc_from" says where they start. "covered_to" is where the forecast ends.
async function forecastRain(get, at, pin) {
  const grid = (await get((await get(`https://api.weather.gov/points/${pin.lat.toFixed(4)},${pin.lng.toFixed(4)}`)).properties.forecastGridData)).properties;
  const segs = grid.quantitativePrecipitation.values.map(x => {
    const [a, d] = x.validTime.split('/'), m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?)?$/.exec(d), t = Date.parse(a);
    return {a: t, b: t + ((+m[1] || 0) * 24 + (+m[2] || 0)) * HOUR, v: (x.value || 0) / 25.4};     // mm to inches
  });
  if (!segs.length) throw new Error('no rain forecast');
  const gridEnd = Math.max(...segs.map(s => s.b)); let end = gridEnd;
  if (gridEnd < at + 72 * HOUR) {
    const q = new URLSearchParams({geometry: `${pin.lng},${pin.lat}`, geometryType: 'esriGeometryPoint', sr: '4326', layers: 'all:11,13,14,15,16,17,18,19,20,21,22,23,24,25', tolerance: '0', mapExtent: [pin.lng - .1, pin.lat - .1, pin.lng + .1, pin.lat + .1].join(), imageDisplay: '400,400,96', returnGeometry: 'false', f: 'json'});
    const j = await get(QPF + 'identify?' + q).catch(() => null), utc = s => Date.parse(s.replace(' ', 'T') + 'Z');
    if (Array.isArray(j?.results)) {
      const all = j.results.map(({layerId, attributes: r}) => ({layerId, a: utc(r['Start Time']), b: utc(r['End Time']), v: +r.QPF})), week = all.find(r => r.layerId === 11);
      all.filter(r => r.layerId !== 11 && r.b > gridEnd).forEach(r => { const a = Math.max(r.a, gridEnd); segs.push({a, b: r.b, v: r.v * (r.b - a) / (r.b - r.a)}); });
      end = Math.max(gridEnd, week ? week.a + 72 * HOUR : at + 72 * HOUR);     // no 7-day area at the pin: no rain on the map
    }
  }
  const sum = h => +segs.reduce((t, s) => t + s.v * Math.max(0, Math.min(s.b, at + h * HOUR) - Math.max(s.a, at)) / (s.b - s.a), 0).toFixed(2);
  return {in_6h: sum(6), in_24h: sum(24), in_72h: sum(72), updated: grid.updateTime, wpc_from: end > gridEnd ? iso(gridEnd) : null, covered_to: iso(Math.min(end, at + 72 * HOUR))};
}

const SOURCES = {
  // observed stage and flow, and the NWS river forecast as it stood at this moment
  rivers: Object.keys(RIVERS).map(id => [id, async (get, at) => {
    const j = await get(NWPS + id + '/stageflow'), row = r => ({at: r.validTime, stage_ft: good(r.primary), flow_kcfs: good(r.secondary)});
    const seen = (j.observed?.data || []).filter(r => good(r.primary) != null && Date.parse(r.validTime) <= at).map(row), now = seen.at(-1);
    if (!now) throw new Error('no reading');
    const ago = h => seen.findLast(r => Date.parse(r.at) <= Date.parse(now.at) - h * HOUR)?.stage_ft ?? null;
    return {name: RIVERS[id], ...now, stage_ft_3h_before: ago(3), stage_ft_12h_before: ago(12), forecast_issued: j.forecast?.issuedTime ?? null, forecast: (j.forecast?.data || []).map(row)};
  }]),
  // rain that fell at the nearest USGS rain gauges
  rain_fallen: Object.keys(RAIN).map(id => [id, async (get, at) => {
    const q = new URLSearchParams({f: 'json', monitoring_location_id: 'USGS-' + id, parameter_code: '00045', time: `${iso(at - 24 * HOUR)}/${iso(at)}`, limit: '500', skipGeometry: 'true', properties: 'time,value'});
    const v = ((await get(USGS + q)).features || []).map(f => [Date.parse(f.properties.time), parseFloat(f.properties.value)]).filter(([t, x]) => t && x >= 0);
    if (!v.length) throw new Error('no reading');
    const sum = h => +v.filter(([t]) => t > at - h * HOUR).reduce((a, [, x]) => a + x, 0).toFixed(2);
    return {name: RAIN[id], last_reading: iso(Math.max(...v.map(x => x[0]))), in_1h: sum(1), in_6h: sum(6), in_24h: sum(24)};
  }]),
  // NWS forecast rain at the pin itself, counted from this moment
  rain_forecast: [['next', forecastRain]],
  alerts: [['active', async (get, at, pin) => (await get(`https://api.weather.gov/alerts/active?point=${pin.lat.toFixed(4)},${pin.lng.toFixed(4)}`)).features
    .map(({properties: p}) => ({event: p.event, severity: p.severity, sent: p.sent, ends: p.ends || p.expires, headline: p.headline}))]],
  township_gauges: [['latest', async (get, at, pin, township) => Object.fromEntries(Object.entries((await township()).gauges).map(([k, g]) => [k, {name: g.name, at: g.latest?.t, stage_ft: g.latest?.stage, datum_navd88: g.datum_navd88}]))]]
};

async function getJSON(url) {
  const r = await fetch(url, {headers: {accept: 'application/geo+json, application/json', 'user-agent': 'road-closure-pins'}, signal: AbortSignal.timeout(TIMEOUT)});
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
export async function collect(pin, at, township, get = getJSON, wait = RETRY_AFTER) {
  const data = {v: 2, missing: []};
  await Promise.all(Object.entries(SOURCES).flatMap(([group, list]) => { data[group] = {}; return list.map(async ([key, read]) => {
    for (let tries = 1; ; tries++) {
      try { data[group][key] = await read(get, at, pin, township); return; }
      catch (e) { if (tries === 2) { data.missing.push(`${group}.${key}: ${String(e.message || e).slice(0, 80)}`); return; } await new Promise(r => setTimeout(r, wait)); }
    }
  }); }));
  return data;
}
export async function record(env, pinId, at, action, pin) {
  try { await env.DB.prepare('INSERT OR IGNORE INTO conditions (pin_id, at, action, data) VALUES (?, ?, ?, ?)').bind(pinId, at, action, JSON.stringify(await collect(pin, at, () => townshipGauges(env)))).run(); }
  catch (e) { console.error('conditions not saved', e); }
}
