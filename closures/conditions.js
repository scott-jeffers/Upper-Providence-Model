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
  // NWS forecast rain at the pin itself
  rain_forecast: [['in_next_6h', 7], ['in_next_24h', 1], ['in_next_72h', 9]].map(([k, layer]) => [k, async (get, at, pin) => {
    const q = new URLSearchParams({geometry: `${pin.lng},${pin.lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects', outFields: 'qpf,issue_time', returnGeometry: 'false', f: 'json'});
    const j = await get(`${QPF}${layer}/query?${q}`); if (!Array.isArray(j.features)) throw new Error('no answer');
    const top = j.features.map(f => f.attributes).sort((a, b) => b.qpf - a.qpf)[0];
    return {inches: top ? top.qpf : 0, issued_utc: top ? top.issue_time : null};
  }]),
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
  const data = {v: 1, missing: []};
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
