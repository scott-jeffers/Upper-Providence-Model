/* Brandywine Flood Watch: live rain and river conditions, HEC-RAS flood maps and NWS flood-stage maps.
   Plain web page (no build step). Map: MapLibre GL. */
(function () {
'use strict';

// ------------------------------------------------------------------ config (each site sets window.SITE in its index.html; defaults = Brandywine)
const SITE = Object.assign({
  name: 'Brandywine Flood Watch', v: '20261201c',
  fit: [[-75.99, 39.86], [-75.55, 40.15]], center: [-75.76, 40.0], zoom: 10.2,
  gaugeBbox: [-76.05, 39.84, -75.50, 40.20],
  gaugeOrder: ['DWNP1', 'CDFP1', 'MODP1', 'COTP1', 'HNBP1'],
  gaugeMaps: 'data/gauges/gauges.json', watershed: 'data/gauges/watershed.json', wsLabel: 'Whole watershed',
  wsNote: 'Areas: Honey Brook and Coatesville for the upper West Branch, Modena for the lower West Branch, Downingtown for the East Branch and Valley Creek, Chadds Ford for Buck &amp; Doe Run and the main stem.',
  femaWide: {img: 'data/fema_wide.png', coords: [[-75.99, 40.15], [-75.55, 40.15], [-75.55, 39.86], [-75.99, 39.86]]},
  atlas: '../County/', referenceStorm: '10yr-6-hr', referenceNote: '',
  river: null, township: null, gaugeLink: null,
  downloads: {release: 'https://github.com/scott-jeffers/exton-stormwater/releases/download/brandywine-models-v0.9/', notes: 'https://github.com/scott-jeffers/exton-stormwater/releases/tag/brandywine-models-v0.9',
    readme: 'https://github.com/scott-jeffers/exton-stormwater/tree/main/BrandywineModels', license: 'https://github.com/scott-jeffers/exton-stormwater/blob/main/NOTICE.md',
    blurb: 'HEC-RAS 2D projects, draft v0.9 for review. Each zip has geometry, plans, terrain and boundary data.',
    files: [['M01_ValleyCreek.zip', 'Valley Creek (Exton)', '278 MB'], ['M02_Downingtown.zip', 'Downingtown (East Branch)', '468 MB'], ['M03_UpperEastBranch_MarshCreek.zip', 'Upper East Branch and Marsh Creek', '936 MB'],
      ['M04_WestBranch_Coatesville.zip', 'West Branch and Coatesville', '931 MB'], ['M05_BrandywineMain.zip', 'Brandywine main stem to Chadds Ford', '376 MB'], ['M12_BuckDoeRun.zip', 'Buck and Doe Run', '521 MB'],
      ['S01_Downingtown_MaryStWetland.zip', 'Study: Mary St wetland, Downingtown', '396 MB']]}
}, window.SITE || {});
const M = window.MODEL_LAYERS;
const CAT = window.SCENARIO_INDEX || [];
const A14 = M.atlas14;
const CENTER = [A14.lat, A14.lon];
const GAUGE_BBOX = SITE.gaugeBbox;
const IEM = 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/';
const QPF = 'https://mapservices.weather.noaa.gov/vector/rest/services/precip/wpc_qpf/MapServer';
const NFHL = 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer';
const USGS = 'https://api.waterdata.usgs.gov/ogcapi/v0/collections/';
const NWPS = 'https://api.water.noaa.gov/nwps/v1/gauges/';
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
const ATLAS = SITE.atlas;
const FLOOD_EVENTS = /flood|flash|hydrolog|heavy rain|tropical|hurricane/i;
const HAS_PIPES = !!(M.pipes && M.pipes.features && M.pipes.features.length);
const CATS = ['action', 'minor', 'moderate', 'major'];
const CATC = {normal: '#2e9e6b', action: '#f5c400', minor: '#f08a24', moderate: '#e0352b', major: '#a23cc8', record: '#5b1d7a', channel: '#5aa6d8'};
const CATRGB = Object.fromEntries(Object.entries(CATC).map(([k, h]) => [k, [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))]));
const CATNAME = {action: 'Action', minor: 'Minor', moderate: 'Moderate', major: 'Major'};

// ------------------------------------------------------------------ helpers
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const fmtIn = v => (v == null || isNaN(v)) ? '–' : (v < 0.005 ? '0.00"' : v.toFixed(2) + '"');
const ft1 = v => v == null || !isFinite(v) ? '–' : v.toFixed(1) + ' ft';
const isPhone = () => matchMedia('(max-width:760px)').matches;
async function getJSON(url, opts) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
  try { const r = await fetch(url, Object.assign({signal: ctl.signal}, opts || {})); if (!r.ok) throw new Error(r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
const EMPTY = {type: 'FeatureCollection', features: []};
const BLANK = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
function returnPeriod(depth, durKey) {
  if (depth == null) return null;
  let row; const j = A14.dur.indexOf(durKey), rp = A14.rp;
  if (j >= 0) row = A14.depth[j]; else return null;
  if (depth < row[0]) return {rp: 0, label: 'less than a 1-year storm'};
  for (let i = 1; i < rp.length; i++) if (depth <= row[i]) {
    const f = (Math.log(depth) - Math.log(row[i - 1])) / (Math.log(row[i]) - Math.log(row[i - 1]));
    const y = Math.exp(Math.log(rp[i - 1]) + f * (Math.log(rp[i]) - Math.log(rp[i - 1])));
    return {rp: y, label: 'about a ' + niceRP(y) + '-year storm'};
  }
  return {rp: 1000, label: 'more than a 1,000-year storm'};
}
function niceRP(y) { if (y < 1.5) return '1'; const s = [1, 2, 5, 10, 25, 50, 100, 200, 500, 1000]; let b = s[0]; for (const v of s) if (Math.abs(Math.log(v / y)) < Math.abs(Math.log(b / y))) b = v; return String(b); }
function bboxOf(geom) {
  let x0 = 180, y0 = 90, x1 = -180, y1 = -90;
  const walk = c => { if (typeof c[0] === 'number') { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); } else c.forEach(walk); };
  (geom.type === 'GeometryCollection' ? geom.geometries : [geom]).forEach(g => walk(g.coordinates)); return [[x0, y0], [x1, y1]];
}
const corners = b => [[b[0][1], b[1][0]], [b[1][1], b[1][0]], [b[1][1], b[0][0]], [b[0][1], b[0][0]]]; // [[s,w],[n,e]] -> image coords

// ------------------------------------------------------------------ map
const rast = (tiles, o) => Object.assign({type: 'raster', tiles: [tiles], tileSize: 256}, o || {});
const exportTiles = (url, layers, dpi = 96) => `${url}/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=png32&transparent=true&dpi=${dpi}&layers=show:${layers}&f=image`;
const style = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    img: rast(ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', {maxzoom: 19, attribution: 'Imagery: Esri, Maxar, Earthstar'}),
    imgRoads: rast(ESRI + 'Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', {maxzoom: 19}),
    imgLabels: rast(ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {maxzoom: 19}),
    gray: rast(ESRI + 'Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', {maxzoom: 16, attribution: 'Esri, HERE, Garmin, © OpenStreetMap contributors'}),
    grayRef: rast(ESRI + 'Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', {maxzoom: 16}),
    streets: rast(ESRI + 'World_Street_Map/MapServer/tile/{z}/{y}/{x}', {maxzoom: 19, attribution: 'Esri'}),
    topo: rast('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}', {maxzoom: 16, attribution: 'USGS The National Map'}),
    ofm: {type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '3D buildings: <a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> © OpenMapTiles © OpenStreetMap contributors'},
    dem: {type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 14, encoding: 'terrarium', attribution: 'Terrain: Mapzen / AWS Terrain Tiles'}
  },
  layers: [{id: 'bg', type: 'background', paint: {'background-color': '#dfe4e8'}},
    {id: 'b-img', type: 'raster', source: 'img'}, {id: 'b-gray', type: 'raster', source: 'gray', layout: {visibility: 'none'}},
    {id: 'b-streets', type: 'raster', source: 'streets', layout: {visibility: 'none'}}, {id: 'b-topo', type: 'raster', source: 'topo', layout: {visibility: 'none'}}]
};
const map = new maplibregl.Map({container: 'map', style, center: SITE.center, zoom: SITE.zoom, maxPitch: 78, attributionControl: {compact: true},
  dragRotate: true, touchPitch: true, cooperativeGestures: false});
map.addControl(new maplibregl.NavigationControl({visualizePitch: true, showCompass: true}), 'top-right');
map.addControl(new maplibregl.ScaleControl({unit: 'imperial', maxWidth: 90}), 'bottom-left');
window.__map = map;

const BASEMAPS = {Imagery: ['b-img', 'r-imgRoads', 'r-imgLabels'], Light: ['b-gray', 'r-grayRef'], Streets: ['b-streets'], Topo: ['b-topo']};
let curBase = 'Imagery';
function setBase(name) {
  curBase = name;
  Object.values(BASEMAPS).flat().forEach(id => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', 'none'));
  BASEMAPS[name].forEach(id => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', 'visible'));
  map.setPaintProperty('bldg3d', 'fill-extrusion-color', name === 'Imagery' ? '#e9e5df' : '#d7dbe0');
}

// ------------------------------------------------------------------ layer stack (added once the style is ready)
const pts = (fc) => ({type: 'geojson', data: fc || EMPTY});
function addLayers() {
  const S = (id, src) => map.addSource(id, src);
  // FEMA's flood-zone layer only draws at scales larger than 1:36,112, so wide zooms use a pre-rendered image of the zones
  // (tools/fema_overlay.py) and live FEMA tiles take over from zoom 13.
  S('fema', rast(exportTiles(NFHL, 28), {tileSize: 512, attribution: 'FEMA NFHL', minzoom: 13}));
  S('femaLo', SITE.femaWide ? {type: 'image', url: SITE.femaWide.img, coordinates: SITE.femaWide.coords} : rast(exportTiles(NFHL, 28, 4), {tileSize: 512, attribution: 'FEMA NFHL', maxzoom: 13}));
  S('past1h', rast(IEM + 'q2-n1p-900913/{z}/{x}/{y}.png')); S('past24h', rast(IEM + 'q2-p24h-900913/{z}/{x}/{y}.png')); S('past72h', rast(IEM + 'q2-p72h-900913/{z}/{x}/{y}.png'));
  S('qpf', rast(exportTiles(QPF, 7), {tileSize: 512, attribution: 'NWS WPC'}));
  IMG_LAYERS.forEach(id => S(id, {type: 'image', url: BLANK, coordinates: corners([[39.9, -75.8], [40.0, -75.7]])}));
  S('floodT', {type: 'raster', tiles: ['fwd://none/{z}/{x}/{y}'], tileSize: 256, maxzoom: 16});
  S('fcat', {type: 'image', url: BLANK, coordinates: corners([[39.9, -75.8], [40.0, -75.7]])});
  S('wshed', {type: 'image', url: BLANK, coordinates: corners([[39.9, -75.8], [40.0, -75.7]])});
  S('wshed2', {type: 'image', url: BLANK, coordinates: corners([[39.9, -75.8], [40.0, -75.7]])});
  S('ws', pts(M.watershed)); S('streams', pts(M.streams)); S('munis', pts(M.municipalities)); S('models', pts(M.models)); S('allx', pts(M.crossings)); S('pipes', pts(M.pipes)); S('outfalls', pts(M.outfalls));
  S('camsR', pts()); S('camsT', pts()); S('alerts', pts()); S('roads', pts()); S('xings', pts()); S('bpts', pts()); S('bfp', pts()); S('gauges', pts()); S('twp', pts()); S('hwm', pts()); S('usgsIda', pts()); S('reach', pts());
  RADAR.forEach((f, i) => S('radar' + i, rast(IEM + f + '/{z}/{x}/{y}.png', {attribution: 'NEXRAD via Iowa Environmental Mesonet'})));
  const L = (o, before) => map.addLayer(o, before);
  const hidden = {visibility: 'none'};
  ['past1h', 'past24h', 'past72h'].forEach(k => L({id: k, type: 'raster', source: k, layout: hidden, paint: {'raster-opacity': .7}}));
  L({id: 'qpf', type: 'raster', source: 'qpf', layout: hidden, paint: {'raster-opacity': .62}});
  IMG_LAYERS.forEach(id => L({id, type: 'raster', source: id, paint: {'raster-opacity': .85, 'raster-fade-duration': 0, 'raster-resampling': 'linear'}}));
  L({id: 'floodT', type: 'raster', source: 'floodT', paint: {'raster-opacity': .85, 'raster-fade-duration': 0, 'raster-resampling': 'nearest'}});
  L({id: 'femaLo', type: 'raster', source: 'femaLo', maxzoom: 13, layout: hidden, paint: {'raster-opacity': .45, 'raster-fade-duration': 0}});
  L({id: 'fema', type: 'raster', source: 'fema', minzoom: 13, layout: hidden, paint: {'raster-opacity': .6}});
  L({id: 'wshed2', type: 'raster', source: 'wshed2', maxzoom: 12.5, layout: hidden, paint: {'raster-opacity': .9, 'raster-fade-duration': 0, 'raster-resampling': 'nearest'}});
  L({id: 'wshed', type: 'raster', source: 'wshed', minzoom: 12.5, layout: hidden, paint: {'raster-opacity': .85, 'raster-fade-duration': 0, 'raster-resampling': 'nearest'}});
  S('wshedT', {type: 'raster', tiles: ['wsl://none/{z}/{x}/{y}.png?l=0'], tileSize: 256, maxzoom: 16});
  L({id: 'wshedT', type: 'raster', source: 'wshedT', layout: hidden, paint: {'raster-opacity': .85, 'raster-fade-duration': 0, 'raster-resampling': 'nearest'}});
  L({id: 'fcat', type: 'raster', source: 'fcat', layout: hidden, paint: {'raster-opacity': .82, 'raster-fade-duration': 0, 'raster-resampling': 'nearest'}});
  L({id: 'r-imgRoads', type: 'raster', source: 'imgRoads', paint: {'raster-opacity': .9}});
  L({id: 'r-imgLabels', type: 'raster', source: 'imgLabels'});
  L({id: 'r-grayRef', type: 'raster', source: 'grayRef', layout: hidden});
  L({id: 'models', type: 'line', source: 'models', layout: hidden, paint: {'line-color': '#f0e6a0', 'line-width': 1.5, 'line-dasharray': [3, 2]}});
  L({id: 'ws', type: 'line', source: 'ws', paint: {'line-color': '#ffffff', 'line-width': 2.2, 'line-opacity': .85, 'line-dasharray': [4, 2]}});
  L({id: 'streams', type: 'line', source: 'streams', layout: hidden, paint: {'line-color': '#4aa3df', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, .6, 14, 2]}});
  L({id: 'munis', type: 'line', source: 'munis', layout: hidden, paint: {'line-color': '#c4a7e7', 'line-width': 1.4}});
  L({id: 'reach', type: 'line', source: 'reach', layout: hidden, paint: {'line-color': '#ffffff', 'line-width': 2, 'line-opacity': .7, 'line-dasharray': [1, 1.5]}});
  L({id: 'alerts-f', type: 'fill', source: 'alerts', paint: {'fill-color': ['case', ['in', 'Warning', ['get', 'event']], '#e0352b', '#f5c400'], 'fill-opacity': .1}});
  L({id: 'alerts-l', type: 'line', source: 'alerts', paint: {'line-color': ['case', ['in', 'Warning', ['get', 'event']], '#e0352b', '#d8a800'], 'line-width': 2}});
  L({id: 'usgsIda', type: 'line', source: 'usgsIda', layout: hidden, paint: {'line-color': '#ff8a65', 'line-width': 2, 'line-dasharray': [3, 2]}});
  L({id: 'bldg3d', type: 'fill-extrusion', source: 'ofm', 'source-layer': 'building', minzoom: 13, layout: hidden,
    paint: {'fill-extrusion-color': '#e9e5df', 'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 6], 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': .88}});
  const dcol = ['step', ['get', 'max_ft'], '#fbbf24', 3, '#f97316', 5, '#dc2626'];
  L({id: 'bfp', type: 'fill', source: 'bfp', minzoom: 14, paint: {'fill-color': dcol, 'fill-opacity': .85, 'fill-outline-color': '#7f1d1d'}});
  L({id: 'bfp3d', type: 'fill-extrusion', source: 'bfp', minzoom: 13, layout: hidden, paint: {'fill-extrusion-color': dcol, 'fill-extrusion-height': 9.5, 'fill-extrusion-opacity': .95}});
  L({id: 'bpts', type: 'circle', source: 'bpts', maxzoom: 14, paint: {'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2.2, 13, 4.5], 'circle-color': dcol, 'circle-stroke-color': '#7f1d1d', 'circle-stroke-width': .8}});
  L({id: 'bpts2', type: 'circle', source: 'bpts', minzoom: 14, filter: ['!', ['has', 'fp']], paint: {'circle-radius': 6, 'circle-color': dcol, 'circle-stroke-color': '#7f1d1d', 'circle-stroke-width': 1}});
  L({id: 'roads-case', type: 'line', source: 'roads', layout: {'line-cap': 'round', 'line-join': 'round'}, paint: {'line-color': '#1b1b1b', 'line-opacity': .55, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 16, 10]}});
  L({id: 'roads', type: 'line', source: 'roads', layout: {'line-cap': 'round', 'line-join': 'round'}, paint: {'line-color': ['case', ['>=', ['get', 'max_ft'], 2], '#e0352b', '#f08a24'], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.5, 16, 7]}});
  L({id: 'pipes', type: 'line', source: 'pipes', layout: hidden, minzoom: 12, paint: {'line-color': ['case', ['has', 'qa'], '#fb923c', '#c4b5fd'], 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 17, 3.5]}});
  L({id: 'outfalls', type: 'circle', source: 'outfalls', layout: hidden, minzoom: 12, paint: {'circle-radius': 3.5, 'circle-color': '#ede9fe', 'circle-stroke-color': '#6d28d9', 'circle-stroke-width': 1.4}});
  L({id: 'allx', type: 'circle', source: 'allx', layout: hidden, minzoom: 11, paint: {'circle-radius': 3.5, 'circle-color': '#e2e8f0', 'circle-stroke-color': '#334155', 'circle-stroke-width': 1.2}});
  L({id: 'xings', type: 'circle', source: 'xings', paint: {'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2.2, 12, 4, 15, 8], 'circle-color': ['case', ['>', ['get', 'overtop_ft'], 1], '#e0352b', '#f08a24'], 'circle-stroke-color': '#111', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 9, .6, 13, 1.6]}});
  L({id: 'hwm', type: 'circle', source: 'hwm', layout: hidden, paint: {'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, ['case', ['get', 'photo'], 4.5, 3], 15, ['case', ['get', 'photo'], 9, 6]],
    'circle-color': ['case', ['get', 'photo'], '#ff7043', '#ffccbc'], 'circle-stroke-color': '#4e1a0b', 'circle-stroke-width': 1.5}});
  RADAR.forEach((f, i) => L({id: 'radar' + i, type: 'raster', source: 'radar' + i, layout: hidden, paint: {'raster-opacity': .75, 'raster-fade-duration': 0}}));
  L({id: 'tcams', type: 'circle', source: 'camsT', layout: hidden, paint: {'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 3.5, 13, 6], 'circle-color': '#475569', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5}});
  L({id: 'rcams', type: 'circle', source: 'camsR', layout: hidden, paint: {'circle-radius': 7, 'circle-color': '#0e7490', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5}});
  L({id: 'rcams-l', type: 'circle', source: 'camsR', layout: hidden, paint: {'circle-radius': 2.6, 'circle-color': '#fff'}});
  L({id: 'gauges', type: 'circle', source: 'gauges', paint: {'circle-radius': ['interpolate', ['linear'], ['zoom'], 10.5, ['case', ['get', 'nws'], 8, 0], 11.5, ['case', ['get', 'nws'], 8, 5.5]], 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 10.5, ['case', ['get', 'nws'], 2, 0], 11.5, 2]}});
  L({id: 'gauges-l', type: 'symbol', source: 'gauges', filter: ['get', 'nws'], minzoom: 10.5,
    layout: {'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-offset': [0, 1.35], 'text-anchor': 'top', 'text-optional': true},
    paint: {'text-color': '#13263a', 'text-halo-color': '#fff', 'text-halo-width': 1.6}});
  L({id: 'twp', type: 'circle', source: 'twp', paint: {'circle-radius': 7.5, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5}});
  L({id: 'twp-l', type: 'symbol', source: 'twp', minzoom: 11, layout: {'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-offset': [0, 1.35], 'text-anchor': 'top', 'text-optional': true}, paint: {'text-color': '#13263a', 'text-halo-color': '#fff', 'text-halo-width': 1.6}});
}

// ------------------------------------------------------------------ 3D
let is3d = false;
function set3d(on) {
  is3d = on; $('btn3d').setAttribute('aria-pressed', on); $('btn3d').textContent = on ? '2D' : '3D';
  $('btn3d').title = on ? 'Flat map' : 'Tilt the map and show 3D buildings';
  vis('bldg3d', on); applyVis();
  if (on) {
    map.setTerrain({source: 'dem', exaggeration: 1.4});
    map.easeTo({pitch: 60, bearing: map.getBearing() || -18, zoom: Math.max(map.getZoom(), 14.2), duration: 1100});
  } else {
    map.setTerrain(null); map.easeTo({pitch: 0, bearing: 0, duration: 700});
  }
}
$('btn3d').onclick = () => set3d(!is3d);

// ------------------------------------------------------------------ radar loop
const LOOP = [50, 45, 40, 35, 30, 25, 20, 15, 10, 5, 0];
const RADAR = LOOP.map(m => m ? 'nexrad-n0q-900913-m' + String(m).padStart(2, '0') + 'm' : 'nexrad-n0q-900913');
let loopTimer = null, loopIdx = 10;
function showFrame(i) { RADAR.forEach((f, k) => map.setLayoutProperty('radar' + k, 'visibility', k === i ? 'visible' : 'none')); loopIdx = i; $('loopSlider').value = i; $('loopLabel').textContent = LOOP[i] ? LOOP[i] + ' min ago' : 'now'; }
function startLoop() { $('loopBar').hidden = false; clearInterval(loopTimer); $('loopPlay').textContent = '❚❚'; $('loopPlay').setAttribute('aria-label', 'Pause radar loop'); loopTimer = setInterval(() => showFrame((loopIdx + 1) % RADAR.length), 650); }
function stopLoop(hide) { clearInterval(loopTimer); loopTimer = null; $('loopPlay').textContent = '▶'; $('loopPlay').setAttribute('aria-label', 'Play radar loop'); if (hide) { $('loopBar').hidden = true; RADAR.forEach((f, k) => map.setLayoutProperty('radar' + k, 'visibility', 'none')); } }
$('loopPlay').onclick = () => loopTimer ? stopLoop(false) : startLoop();
$('loopSlider').oninput = e => { stopLoop(false); showFrame(+e.target.value); };

// ------------------------------------------------------------------ layers panel
const WIN = {'1h': '1 hr', '24h': '1 day', '72h': '3 days', '6h': '6 hr', '48h': '2 days', '120h': '5 days', '168h': '7 days'};
const QPFL = {'6h': 7, '24h': 1, '48h': 8, '72h': 9, '120h': 10, '168h': 11};
const vis = (ids, on) => [].concat(ids).forEach(id => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'));
const LAYERS = [
  {group: 'Live weather'},
  {id: 'radar', name: 'Radar now', sw: 'linear-gradient(90deg,#04e9e7,#02fd02,#fdf802,#fd0000)', add: () => { if (state.loop) toggle('loop', false); vis('radar10', true); }, rm: () => { if (!state.loop) vis('radar10', false); }},
  {id: 'loop', more: 1, name: 'Radar loop, last 50 min', sw: 'linear-gradient(90deg,#02fd02,#fd9500,#fd0000)', add: () => { if (state.radar) toggle('radar', false); startLoop(); }, rm: () => stopLoop(true)},
  {id: 'past', more: 1, name: 'Rain that has fallen', sw: 'linear-gradient(90deg,#9ee39e,#2a9df4,#c20f0f)', choices: ['1h', '24h', '72h'], val: '24h',
    add: v => vis('past' + v, true), rm: () => vis(['past1h', 'past24h', 'past72h'], false)},
  {id: 'qpf', name: 'Forecast rain (NWS)', sw: 'linear-gradient(90deg,#7cfc00,#1e90ff,#8a2be2)', choices: ['6h', '24h', '48h', '72h', '120h', '168h'], val: '6h',
    add: v => { map.getSource('qpf').setTiles([exportTiles(QPF, QPFL[v])]); vis('qpf', true); }, rm: () => vis('qpf', false)},
  {id: 'alerts', name: 'NWS warning areas', sw: '#e0352b', on: true, add: () => vis(['alerts-f', 'alerts-l'], true), rm: () => vis(['alerts-f', 'alerts-l'], false)},
  {group: 'Flood model'},
  {id: 'flood', name: 'Flood depth', sw: 'linear-gradient(90deg,#add8f0,#3182ce,#08308c,#3c0a6e)', on: true, opacity: 'flood', add: applyVis, rm: applyVis},
  {id: 'roads', name: 'Flooded roads', sw: '#e0352b', on: true, add: applyVis, rm: applyVis},
  {id: 'xings', more: 1, name: 'Culverts and bridges over-topped', sw: '#f08a24', add: applyVis, rm: applyVis},
  {id: 'bldg', more: 1, name: 'Buildings with water alongside', sw: '#f97316', add: applyVis, rm: applyVis},
  {id: 'fcat', more: 1, name: 'NWS flood-level map (when open)', sw: 'linear-gradient(90deg,#f5c400,#f08a24,#e0352b,#a23cc8)', on: true, opacity: 'fcat', add: applyVis, rm: applyVis},
  {group: 'Gauges and reference'},
  {id: 'gauges', name: 'Stream gauges (live)', sw: '#2e9e6b', on: true, add: () => vis(['gauges', 'gauges-l', 'twp', 'twp-l'], true), rm: () => vis(['gauges', 'gauges-l', 'twp', 'twp-l'], false)},
  ...(SITE.cams ? [{id: 'rcams', name: 'River cameras (USGS)', sw: '#0e7490', on: true, add: () => vis(['rcams', 'rcams-l'], true), rm: () => vis(['rcams', 'rcams-l'], false)},
    {id: 'tcams', name: 'Road cameras', sw: '#475569', add: () => { loadRoadCams(); vis('tcams', true); roadCamLabel(); }, rm: () => { vis('tcams', false); roadCamLabel(); }}] : []),
  {id: 'fema', name: 'FEMA flood zones', sw: 'rgba(0,120,255,.45)', add: () => vis(['fema', 'femaLo'], true), rm: () => vis(['fema', 'femaLo'], false)},
  ...(HAS_PIPES ? [{id: 'pipes', more: 1, name: 'Storm sewers (modeled)', sw: '#c4b5fd', add: () => vis('pipes', true), rm: () => vis('pipes', false)}, {id: 'outfalls', more: 1, name: 'Storm sewer outfalls', sw: '#6d28d9', add: () => vis('outfalls', true), rm: () => vis('outfalls', false)}] : []),
  {id: 'allx', more: 1, name: 'All modeled road crossings', sw: '#e2e8f0', add: () => vis('allx', true), rm: () => vis('allx', false)},
  {id: 'streams', more: 1, name: 'Streams', sw: '#4aa3df', add: () => vis('streams', true), rm: () => vis('streams', false)},
  {id: 'ws', more: 1, name: 'Watershed boundary', sw: '#ffffff', on: true, add: () => vis('ws', true), rm: () => vis('ws', false)},
  {id: 'models', more: 1, name: 'Model areas', sw: '#e0d68a', add: () => vis('models', true), rm: () => vis('models', false)},
  {id: 'munis', more: 1, name: 'Municipal boundaries', sw: '#c4a7e7', add: () => vis('munis', true), rm: () => vis('munis', false)}
];
const state = {};
if (SITE.atlas) LAYERS.splice(LAYERS.findIndex(d => d.group === 'Gauges and reference'), 0, {group: 'Hurricane Ida, 2021'}, {id: 'hwm', more: 1, name: 'USGS high-water marks and photos', sw: '#ff7043', add: () => { loadHwm(); vis('hwm', true); }, rm: () => vis('hwm', false)}, {id: 'usgsIda', more: 1, name: 'USGS mapped Ida flooding', sw: '#ff8a65', add: () => { loadHwm(); vis('usgsIda', true); }, rm: () => vis('usgsIda', false)});
// the scenario layers follow the tab: Conditions shows them only when NWS forecasts a real storm, River gauges shows the flood-stage map
let liveStorm = false;
function allowed(id) { if (id === 'fcat') return tab === 'gauges' && !!curGauge; if (id === 'wshed') return tab === 'gauges' && !curGauge; if (tab === 'gauges') return false; if (tab === 'now') return liveStorm; return true; }
function updateBanner() {
  const el = $('mapBanner'); if (!el) return;
  const on = !!scen && !!state.flood && allowed('flood'), cs = [selR, selL].map(id => CAT.find(x => x.id === id)).filter(Boolean);
  el.hidden = !on || !cs.length; if (el.hidden) return;
  const nm = cs.map(c => c.short || c.name).join(' + ');
  el.className = 'mbanner ' + scenWhy;
  el.innerHTML = scenWhy === 'forecast' ? `<b>Forecast match</b> · ${esc(nm)}` : scenWhy === 'example' ? `<b>Example storm, not a forecast</b> · ${esc(nm)}` : `<b>Modeled scenario</b> · ${esc(nm)}`;
}
function applyVis() {
  if (!map.getLayer('flood')) return; updateBanner();
  vis(FLOOD_LAYERS, !!state.flood && allowed('flood')); vis(['roads', 'roads-case'], !!state.roads && allowed('roads')); vis('xings', !!state.xings && allowed('xings'));
  const b = !!state.bldg && allowed('bldg'); vis(['bpts', 'bpts2'], b); vis('bfp', b && !is3d); vis('bfp3d', b && is3d);
  vis(['fcat', 'reach'], !!state.fcat && allowed('fcat')); const wsOn = !!state.fcat && allowed('wshed'), wsT = !!(WS && WS.tiles); vis(['wshed', 'wshed2'], wsOn && !wsT); vis('wshedT', wsOn && wsT);
}
function toggle(id, on) {
  const d = LAYERS.find(x => x.id === id); if (!d || on === !!state[id]) return;
  state[id] = on; const cb = document.querySelector(`[data-lyr="${id}"]`); if (cb) cb.checked = on;
  if (on) d.add(d.val); else d.rm();
  document.querySelectorAll(`[data-quick="${id}"]`).forEach(b => b.classList.toggle('on', on));
  renderLegend();
}
function buildPanel() {
  const body = $('layerBody');
  let h = `<div class="lgroup"><div class="lgroup-t">Base map</div><div class="basemaps">${Object.keys(BASEMAPS).map(k => `<button data-bm="${k}" class="${k === curBase ? 'on' : ''}">${k}</button>`).join('')}</div></div>`;
  const item = d => `<label class="lyr"><input type="checkbox" data-lyr="${d.id}"><span class="sw" style="background:${d.sw}"></span><span>${d.name}</span></label>`
    + (d.choices ? `<div class="radio" data-for="${d.id}">${d.choices.map(c => `<button data-c="${c}" class="${c === d.val ? 'on' : ''}">${WIN[c]}</button>`).join('')}</div>` : '')
    + (d.opacity ? `<div class="op"><span>Opacity</span><input type="range" min="20" max="100" value="85" data-op="${d.opacity}" aria-label="${d.name} opacity"></div>` : '');
  const groups = more => { let out = '', g = null, buf = ''; const flush = () => { if (buf) out += `<div class="lgroup"><div class="lgroup-t">${g}</div>${buf}</div>`; buf = ''; };
    LAYERS.forEach(d => { if (d.group) { flush(); g = d.group; return; } if (!!d.more === more) buf += item(d); }); flush(); return out; };
  body.innerHTML = h + groups(false) + `<details class="lmore"><summary>More layers</summary>${groups(true)}</details>`;
  body.querySelectorAll('[data-bm]').forEach(b => b.onclick = () => { setBase(b.dataset.bm); body.querySelectorAll('[data-bm]').forEach(x => x.classList.toggle('on', x === b)); });
  body.querySelectorAll('[data-lyr]').forEach(cb => cb.onchange = () => toggle(cb.dataset.lyr, cb.checked));
  body.querySelectorAll('.radio').forEach(rr => rr.querySelectorAll('button').forEach(b => b.onclick = ev => {
    ev.preventDefault(); const d = LAYERS.find(x => x.id === rr.dataset.for); d.val = b.dataset.c;
    rr.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    if (state[d.id]) { d.rm(); d.add(d.val); } else toggle(d.id, true); renderLegend(); }));
  body.querySelectorAll('[data-op]').forEach(r => r.oninput = () => [].concat(r.dataset.op === 'flood' ? FLOOD_LAYERS : r.dataset.op).forEach(id => map.setPaintProperty(id, 'raster-opacity', r.value / 100)));
  LAYERS.forEach(d => { if (d.on) toggle(d.id, true); });
}
function openSheet(btn, panel, open) {
  const o = open == null ? panel.hidden : open; panel.hidden = !o; btn.setAttribute('aria-expanded', o);
}
$('btnLayers').onclick = () => { openSheet($('btnLayers'), $('layerPanel')); openSheet($('btnDl'), $('dlPanel'), false); };
$('lpClose').onclick = () => openSheet($('btnLayers'), $('layerPanel'), false);
document.querySelectorAll('[data-quick]').forEach(b => b.onclick = () => toggle(b.dataset.quick, !state[b.dataset.quick]));

// ------------------------------------------------------------------ downloads (bottom left)
const DL = SITE.downloads;
if (!DL) $('btnDl').parentElement.hidden = true;
else $('dlPanel').innerHTML = `<div class="sheet-h"><span>Model downloads</span><button class="x" id="dlClose" aria-label="Close downloads">×</button></div>
  <p class="fine" style="margin:0 14px 6px">${DL.blurb}</p>
  <ul class="dl-list">${DL.files.map(([f, n, z]) => `<li><a href="${/^https?:/.test(f) ? f : DL.release + f}" ${/^https?:/.test(f) ? 'target="_blank" rel="noopener"' : 'download'}><span class="n">${n}</span><span class="s">${z}</span></a></li>`).join('')}</ul>
  <div class="dl-foot">${[[DL.notes, 'Release notes'], [DL.readme, 'Model README'], [SITE.gaugeMaps, 'Flood-stage data'], [DL.license, 'License']].filter(x => x[0]).map(([u, t]) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`).join(' · ')}</div>`;
$('btnDl').onclick = () => { openSheet($('btnDl'), $('dlPanel')); openSheet($('btnLayers'), $('layerPanel'), false); };
if (DL) $('dlClose').onclick = () => openSheet($('btnDl'), $('dlPanel'), false);

// ------------------------------------------------------------------ tabs
const SINGLE = SITE.layout === 'single', SIMPLE = SITE.layout === 'simple', PICK = SINGLE || SIMPLE;   // one scrolling panel (conditions, then the flood map) with no tabs
let tab = SINGLE ? 'single' : SIMPLE ? 'gauges' : 'now';
if (SINGLE) { document.body.classList.add('single'); $('pane-flood').hidden = false; $('pane-gauges').hidden = true; }
// simple layout: one panel. The map shows either the NWS flood levels (default) or a storm flood map;
// road, crossing and building details sit in a closed section under the storm map.
let mode = 'storm', booted = false;
function setMode(m) {
  mode = m; tab = m === 'levels' ? 'gauges' : 'flood';
  document.querySelectorAll('#modeSeg button').forEach(b => { const on = b.dataset.mode === m; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  $('pane-gauges').hidden = m !== 'levels'; $('pane-flood').hidden = m !== 'storm';
  document.querySelectorAll('.maplibregl-popup').forEach(p => p.remove());
  if (m === 'levels' && !curGauge) { if (SITE.watershed) showWatershed(true); else if (GM && GAUGE_ORDER[0]) pickGauge(GAUGE_ORDER[0], true); }
  if (m === 'storm' && booted) map.fitBounds(SITE.fit, {padding: isPhone() ? 10 : 40, duration: 700, pitch: map.getPitch()});
  applyVis(); renderLegend();
}
if (SIMPLE) {
  document.body.classList.add('simple');
  const ng = $('nowGauges'); ng.hidden = true; if (ng.previousElementSibling && ng.previousElementSibling.matches('h2')) ng.previousElementSibling.hidden = true;
  // map mode switch
  const sw = document.createElement('div'); sw.className = 'modebox';
  sw.innerHTML = `<div class="seg mode" id="modeSeg" role="group" aria-label="What the map shows">
    <button data-mode="storm" class="on" aria-pressed="true" title="Modeled flood depth for a rainstorm">Storm flooding</button>
    <button data-mode="levels" aria-pressed="false" title="Where water reaches at each NWS river flood level">River flood levels</button></div>`;
  $('pane-now').after(sw); sw.after($('pane-gauges')); $('pane-gauges').after($('pane-flood'));
  sw.querySelectorAll('button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  // rain moves below the map controls
  const rain = document.createElement('details'); rain.className = 'pane rainbox'; rain.innerHTML = '<summary><span class="rt">Rain</span><span id="rainSum" class="rs">Loading…</span></summary>'; const q = $('qpfIssued'), r = q.previousElementSibling, h = r.previousElementSibling, c = q.nextElementSibling;
  [h, r, q, c].forEach(x => x && rain.appendChild(x)); $('pane-flood').after(rain);
  // road, crossing and building details: closed by default, and the road layer only shows while open
  const det = document.createElement('details'); det.className = 'roadbox'; det.id = 'roadBox';
  det.innerHTML = '<summary><span>Roads, crossings and buildings</span><span class="hint">Closures to expect in this storm, with exports for crews</span></summary>';
  const pf = $('pane-flood'); [...pf.children].slice([...pf.children].indexOf($('viewSeg'))).forEach(x => det.appendChild(x)); pf.appendChild(det);
  det.addEventListener('toggle', () => toggle('roads', det.open));
  const rd = LAYERS.find(d => d.id === 'roads'); if (rd) rd.on = false;
  $('pane-gauges').hidden = true; $('pane-flood').hidden = false;
  $('gpick').before($('gdetail'));
  const ld = $('pane-gauges').querySelector('.lede'); if (ld) ld.hidden = true;
}
// single layout: the NWS flood-level maps sit in one collapsible section at the bottom; opening it swaps the map to that view
if (SINGLE && (SITE.gaugeMaps || SITE.watershed)) {
  const box = document.createElement('details'); box.className = 'lvlbox'; box.id = 'lvlBox';
  box.innerHTML = '<summary><span>NWS flood-level maps</span><span class="hint">Where water reaches at the action, minor, moderate and major stages</span></summary>';
  const pg = $('pane-gauges'); pg.hidden = false; pg.classList.add('in-box'); box.appendChild(pg); $('pane-flood').after(box);
  box.addEventListener('toggle', () => {
    document.querySelectorAll('.maplibregl-popup').forEach(p => p.remove());
    if (box.open) { tab = 'gauges'; if (!curGauge) { if (SITE.watershed) showWatershed(true); else if (GM && GAUGE_ORDER[0]) pickGauge(GAUGE_ORDER[0], true); else renderGaugePick(); } }
    else { tab = 'single'; map.fitBounds(SITE.fit, {padding: isPhone() ? 10 : 40}); }
    applyVis(); renderLegend();
  });
}
function setTab(t) {
  if (SIMPLE) return setMode(t === 'gauges' ? 'levels' : 'storm');
  tab = t;
  document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === t));
  ['now', 'flood', 'gauges'].forEach(k => $('pane-' + k).hidden = k !== t);
  document.querySelectorAll('.maplibregl-popup').forEach(p => p.remove());
  applyVis(); renderLegend();
  if (t === 'gauges' && !curGauge) { if (SITE.watershed) showWatershed(true); else if (GM && GAUGE_ORDER[0]) pickGauge(GAUGE_ORDER[0], true); else renderGaugePick(); }
  $('scroll').scrollTop = 0;
}
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => setTab(b.dataset.tab));

// ------------------------------------------------------------------ flood scenarios
const VIEWS = {critical: {road: 2.0, roadLen: 150, mainRoad: 1.0, xing: 1.0, bldg: 3.0, depth: 0.25}, all: {road: 1.0, roadLen: 50, mainRoad: 1.0, xing: 0.5, bldg: 1.5, depth: 0.25}};
let view = 'critical'; const TH = () => VIEWS[view];
const roadOK = p => (p.max_ft >= TH().road && p.len_ft >= TH().roadLen) || ((p.evac || p.major) && p.max_ft >= TH().mainRoad && p.len_ft >= 50);
const xingOK = p => p.overtop_ft >= TH().xing && p.overtop_ft > 0 && !!(p.road && String(p.road).trim());
const bldgOK = p => p.max_ft >= TH().bldg;
const BINS = [[0.25, [173, 216, 240, 150]], [0.5, [116, 180, 230, 175]], [1, [49, 130, 206, 195]], [2, [20, 90, 180, 210]], [3, [8, 48, 140, 225]], [5, [60, 10, 110, 235]]];
let scen = null, vals = null, curScen = null;                  // merged view used by lists, KPIs, clicks and exports
let selR = null, selL = null, scR = null, scL = null, vR = null, vL = null;
const RIVER = !!SITE.river;                                     // site has a river-flood ladder (river drawn over the local storm)
const slotOf = c => RIVER && (c.kind === 'river' || c.kind === 'combo') ? 'R' : 'L';
function loadScript(id) {
  return new Promise((res, rej) => {
    if (window.SCENARIO_DATA && window.SCENARIO_DATA[id]) return res(window.SCENARIO_DATA[id]);
    const s = document.createElement('script'); s.src = 'data/scenarios/' + id + '.js?v=' + SITE.v;
    s.onload = () => res(window.SCENARIO_DATA[id]); s.onerror = () => rej(new Error('missing ' + id)); document.head.appendChild(s);
  });
}
// read raw pixel values without colour management (Safari otherwise shifts 255 'dry' to 254)
function decodePNG(url) {
  const read = src => { const c = document.createElement('canvas'); c.width = src.width; c.height = src.height; const x = c.getContext('2d', {willReadFrequently: true}); x.imageSmoothingEnabled = false; x.drawImage(src, 0, 0); return {w: src.width, h: src.height, d: x.getImageData(0, 0, src.width, src.height).data}; };
  return fetch(url).then(r => r.blob()).then(b => createImageBitmap(b, {colorSpaceConversion: 'none', premultiplyAlpha: 'none'})).then(read)
    .catch(() => new Promise(res => { const im = new Image(); im.onload = () => res(read(im)); im.onerror = () => res(null); im.src = url; }));
}
const sameGrid = (a, b) => a && b && a.w === b.w && a.h === b.h;
// Flood images are drawn at three sizes: full detail, and 3x3 and 9x9 overviews. A browser shrinking a big image skips
// pixels, so narrow streams flickered out when zoomed out. In an overview each pixel takes the deepest water in its
// block for its color and the share of the block that is wet for its opacity, so thin channels stay visible without
// being drawn wider than they are. Same data and the same 0.5 ft rule at every size.
const IMG_LAYERS = ['flood', 'flood3', 'flood9', 'floodR', 'floodR3', 'floodR9'], FLOOD_LAYERS = IMG_LAYERS.concat('floodT');
// ---- tiled flood maps: storms with a "tiles" folder are drawn from z10-z16 depth tiles (R,G = depth x100 ft,
// B = wet share, A = wet) and coloured here, so the full-detail map loads only for what is on screen.
const EMPTY_PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4XmNgYGBgAAAABQABGWkDzwAAAABJRU5ErkJggg=='), c => c.charCodeAt(0)).buffer;
let tileBase = null, tileHave = null;   // tileHave: set of 'z/x/y' that exist (from tiles.json), so missing tiles are never requested
const tileThr = () => TH().depth;
// flood-level tiles: R = first NWS level that wets the pixel (1 action .. 5 record), G = governing gauge; recoloured
// here with each gauge's limit, so 'Now' / 'NWS forecast' / one level just re-filter the same tiles
let wsHave = null;
maplibregl.addProtocol('wsl', async (params, abort) => {
  const m = params.url.match(/^wsl:\/\/(.*)\/(\d+)\/(\d+)\/(\d+)\.png\?l=([\d,]+)/);
  if (!m || m[1] === 'none') return {data: EMPTY_PNG};
  if (!wsHave) wsHave = await fetch(m[1] + '/tiles.json?v=' + SITE.v).then(r => r.json()).then(j => new Set(j.have)).catch(() => new Set());
  if (!wsHave.has(`${m[2]}/${m[3]}/${m[4]}`)) return {data: EMPTY_PNG};
  const r = await fetch(`${m[1]}/${m[2]}/${m[3]}/${m[4]}.png?v=${SITE.v}`, {signal: abort.signal}).catch(() => null);
  if (!r || !r.ok) return {data: EMPTY_PNG};
  const lim = m[5].split(',').map(Number);
  const bm = await createImageBitmap(await r.blob(), {colorSpaceConversion: 'none', premultiplyAlpha: 'none'});
  const c = new OffscreenCanvas(bm.width, bm.height), x = c.getContext('2d'); x.drawImage(bm, 0, 0);
  const img = x.getImageData(0, 0, bm.width, bm.height), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const L = d[i], z = d[i + 1];
    if (!d[i + 3] || !L || L > 5 || z > 4 || L > lim[z]) { d[i + 3] = 0; continue; }
    const col = WS_RGB[L]; d[i] = col[0]; d[i + 1] = col[1]; d[i + 2] = col[2]; d[i + 3] = 215;
  }
  x.putImageData(img, 0, 0);
  return {data: await (await c.convertToBlob({type: 'image/png'})).arrayBuffer()};
});
maplibregl.addProtocol('fwd', async (params, abort) => {
  const m = params.url.match(/^fwd:\/\/(.*)\/(\d+)\/(\d+)\/(\d+)\.png\?t=([\d.]+)/);
  if (!m || m[1] === 'none' || (tileHave && !tileHave.has(`${m[2]}/${m[3]}/${m[4]}`))) return {data: EMPTY_PNG};
  const r = await fetch(`${m[1]}/${m[2]}/${m[3]}/${m[4]}.png`, {signal: abort.signal}).catch(() => null);
  if (!r || !r.ok) return {data: EMPTY_PNG};
  const bm = await createImageBitmap(await r.blob(), {colorSpaceConversion: 'none', premultiplyAlpha: 'none'});
  const c = new OffscreenCanvas(bm.width, bm.height), x = c.getContext('2d'); x.drawImage(bm, 0, 0);
  const img = x.getImageData(0, 0, bm.width, bm.height), d = img.data, thr = +m[5], z = +m[2];
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue; const ft = (d[i] * 256 + d[i + 1]) / 100;
    let col = null; if (ft >= thr) for (const [bb, cc] of BINS) if (ft >= bb) col = cc;
    if (!col) { d[i + 3] = 0; continue; }
    const share = z >= 16 ? 1 : Math.min(1, 0.35 + 1.3 * d[i + 2] / 255);
    d[i] = col[0]; d[i + 1] = col[1]; d[i + 2] = col[2]; d[i + 3] = Math.round(col[3] * share);
  }
  x.putImageData(img, 0, 0);
  return {data: await (await c.convertToBlob({type: 'image/png'})).arrayBuffer()};
});
const tileIdx = {};
async function setTiled(base) {
  if (base && !(base in tileIdx)) tileIdx[base] = await fetch(base + '/tiles.json').then(r => r.json()).then(j => new Set(j.have)).catch(() => null);
  tileBase = base; tileHave = base ? tileIdx[base] : null; const src = map.getSource('floodT'); if (!src) return;
  src.setTiles([base ? `fwd://${base}/{z}/{x}/{y}.png?t=${tileThr()}` : 'fwd://none/{z}/{x}/{y}.png?t=0']);
}
const tileCache = {};
async function tileDepthAt(lng, lat) {
  const n = 2 ** 16, x = (lng + 180) / 360 * n, s = Math.sin(lat * Math.PI / 180), y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  const tx = Math.floor(x), ty = Math.floor(y), key = `${tileBase}/${tx}/${ty}`;
  if (tileHave && !tileHave.has(`16/${tx}/${ty}`)) return 0;
  if (!(key in tileCache)) {
    tileCache[key] = await fetch(`${tileBase}/16/${tx}/${ty}.png`).then(r => r.ok ? r.blob() : null).then(b => b ? createImageBitmap(b, {colorSpaceConversion: 'none', premultiplyAlpha: 'none'}) : null).then(bm => {
      if (!bm) return null; const c = new OffscreenCanvas(256, 256), g = c.getContext('2d'); g.drawImage(bm, 0, 0); return g.getImageData(0, 0, 256, 256).data; }).catch(() => null);
  }
  const d = tileCache[key]; if (!d) return 0;
  const i = (Math.floor((y - ty) * 256) * 256 + Math.floor((x - tx) * 256)) * 4;
  return d[i + 3] ? (d[i] * 256 + d[i + 1]) / 100 : 0;
}
function paintLevels(sc, v, mask) {
  if (!sc || !v) return null;
  const k = sc.value_scale, thr = TH().depth, ft = new Float32Array(v.w * v.h);
  for (let p = 0, i = 0; p < ft.length; p++, i += 4) { const q = v.d[i]; if (q >= 250) continue; const f = q * k; if (f < thr) continue;
    if (mask && mask.d[i] < 250 && mask.d[i] * k >= thr) continue; ft[p] = f; }
  const draw = n => { const w = Math.ceil(v.w / n), h = Math.ceil(v.h / n), c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d'), img = x.createImageData(w, h), o = img.data;
    for (let Y = 0; Y < h; Y++) for (let X = 0; X < w; X++) { let m = 0, cnt = 0, tot = 0;
      for (let yy = Y * n, ye = Math.min(v.h, yy + n); yy < ye; yy++) { const r = yy * v.w; for (let xx = X * n, xe = Math.min(v.w, xx + n); xx < xe; xx++) { tot++; const f = ft[r + xx]; if (f) { cnt++; if (f > m) m = f; } } }
      if (!m) continue; let col = null; for (const [bb, cc] of BINS) if (m >= bb) col = cc;
      if (col) { const j = (Y * w + X) * 4, a = n === 1 ? 1 : Math.min(1, cnt / tot * n); o[j] = col[0]; o[j + 1] = col[1]; o[j + 2] = col[2]; o[j + 3] = Math.round(col[3] * a); } }
    x.putImageData(img, 0, 0); return c.toDataURL(); };
  // zoom at which one image pixel is one screen pixel
  const [[s0, w0], [n0, e0]] = sc.bounds, pxm = (e0 - w0) * 111320 * Math.cos((s0 + n0) / 2 * Math.PI / 180) / v.w, z1 = Math.log2(156543 * Math.cos((s0 + n0) / 2 * Math.PI / 180) / pxm);
  return {urls: [draw(1), draw(3), draw(9)], cuts: [z1 - 1.3, z1 - 2.9]};
}
function setFlood(base, sc, lv) {
  const ids = [base, base + '3', base + '9'];
  ids.forEach((id, i) => map.getSource(id).updateImage(lv ? {url: lv.urls[i], coordinates: corners(sc.bounds)} : {url: BLANK, coordinates: NOWHERE}));
  if (lv) { map.setLayerZoomRange(ids[0], lv.cuts[0], 24); map.setLayerZoomRange(ids[1], lv.cuts[1], lv.cuts[0]); map.setLayerZoomRange(ids[2], 0, lv.cuts[1]); }
}
function paint(sc, v, mask) {      // mask: grid whose wet pixels hide this layer (river wins)
  if (!sc || !v) return BLANK;
  const c = document.createElement('canvas'); c.width = v.w; c.height = v.h;
  const x = c.getContext('2d'), img = x.createImageData(v.w, v.h), d = v.d, o = img.data, thr = TH().depth, k = sc.value_scale;
  for (let i = 0; i < d.length; i += 4) {
    const q = d[i]; if (q >= 250) continue; const ft = q * k; if (ft < thr) continue;
    if (mask && mask.d[i] < 250 && mask.d[i] * k >= thr) continue;
    let col = null; for (const [bb, cc] of BINS) if (ft >= bb) col = cc;
    if (col) { o[i] = col[0]; o[i + 1] = col[1]; o[i + 2] = col[2]; o[i + 3] = col[3]; }
  }
  x.putImageData(img, 0, 0); return c.toDataURL();
}
function maxVals(a, b) {
  if (!sameGrid(a, b)) return a || b;
  const d = new Uint8ClampedArray(a.d.length);
  for (let i = 0; i < d.length; i += 4) { const u = a.d[i], w = b.d[i]; d[i] = u >= 250 ? w : w >= 250 ? u : Math.max(u, w); }
  return {w: a.w, h: a.h, d};
}
function mergeScen(r, l) {
  if (!r || !l) return r || l;
  const byKey = (fa, fb, key, val) => { const m = new Map(); [...fa, ...fb].forEach(f => { const k = key(f), o = m.get(k); if (!o || val(f) > val(o)) m.set(k, f); }); return [...m.values()]; };
  return {meta: {id: r.meta.id + '_with_' + l.meta.id, name: `${r.meta.name} with ${l.meta.name}`, combined: true}, value_scale: r.value_scale, stats: {run_complete: r.stats.run_complete && l.stats.run_complete}, bounds: r.bounds,
    roads: {type: 'FeatureCollection', features: [...r.roads.features, ...l.roads.features]},
    crossings: {type: 'FeatureCollection', features: byKey(r.crossings.features, l.crossings.features, f => f.properties.id, f => f.properties.overtop_ft)},
    buildings: {type: 'FeatureCollection', features: byKey(r.buildings.features, l.buildings.features, f => f.properties.upi, f => f.properties.max_ft)},
    extent: {type: 'FeatureCollection', features: [...r.extent.features, ...l.extent.features]}};
}
const NOWHERE = corners([[39.9, -75.8], [40, -75.7]]);
function drawScenario() {
  const cL = CAT.find(c => c.id === selL), tl = cL && cL.tiles && !scR ? cL.tiles : null;
  setTiled(tl);
  setFlood('flood', scL, scL && !tl ? paintLevels(scL, vL, sameGrid(vR, vL) ? vR : null) : null);
  setFlood('floodR', scR, scR ? paintLevels(scR, vR) : null);
  const f = (fc, ok) => ({type: 'FeatureCollection', features: scen ? fc.features.filter(z => ok(z.properties)) : []});
  map.getSource('roads').setData(scen ? f(scen.roads, roadOK) : EMPTY);
  map.getSource('xings').setData(scen ? f(scen.crossings, xingOK) : EMPTY);
  const bs = scen ? scen.buildings.features.filter(z => bldgOK(z.properties)) : [];
  map.getSource('bpts').setData({type: 'FeatureCollection', features: bs});
  map.getSource('bfp').setData({type: 'FeatureCollection', features: bs.filter(z => z.properties.fp).map(z => ({type: 'Feature', properties: {max_ft: z.properties.max_ft, upi: z.properties.upi}, geometry: {type: 'Polygon', coordinates: [z.properties.fp]}}))});
  updateKPIs(); renderList(); renderLegend();
}
function stormCard(c) {
  const on = c.id === selR || c.id === selL;
  return `<button class="storm${c.event || (c.kind === 'combo' && !RIVER) ? ' ida' : ''}${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-id="${c.id}">
    <span class="t">${esc(c.short || c.name)}</span><span class="d">${esc(c.sub || '')}</span><span class="c">${esc(c.coverage || '')}</span></button>`;
}
function renderStorms() {
  const avail = CAT.filter(c => c.available);
  if (PICK) {
    const opt = (c, sel) => `<option value="${c.id}"${c.id === sel ? ' selected' : ''}>${esc(c.short || c.name)}${c.sub ? ' · ' + esc(c.sub) : ''}</option>`;
    const sel = (slot, lab, cur) => `<label class="pick"><span>${esc(lab)}</span><select data-slot="${slot}"><option value="">None</option>${avail.filter(c => slotOf(c) === slot).map(c => opt(c, cur)).join('')}</select></label>`;
    $('storms').innerHTML = RIVER ? sel('R', (SITE.river.label || 'River flood') + ' (drawn on top)', selR) + sel('L', SITE.river.localLabel || 'Local storm', selL) : sel('L', 'Storm', selL);
    $('storms').querySelectorAll('select').forEach(x => x.onchange = () => {
      $('autoMatch').checked = false; let r = selR, l = selL;
      if (x.dataset.slot === 'R') { r = x.value || null; if (r && (CAT.find(c => c.id === r) || {}).kind === 'combo') l = null; }
      else { l = x.value || null; if (l && r && (CAT.find(c => c.id === r) || {}).kind === 'combo') r = null; }
      chooseScenarios(r, l, true);
    });
    return;
  }
  if (!RIVER) $('storms').innerHTML = avail.map(stormCard).join('');
  else $('storms').innerHTML = `<div class="sgroup"><div class="sg-h">${esc(SITE.river.label || 'River flood')}</div><div class="sgrid">${avail.filter(c => slotOf(c) === 'R').map(stormCard).join('')}</div></div>
    <div class="sgroup"><div class="sg-h">${esc(SITE.river.localLabel || 'Rain on the area')}</div><div class="sgrid">${avail.filter(c => slotOf(c) === 'L').map(stormCard).join('')}</div></div>`;
  $('storms').querySelectorAll('.storm').forEach(b => b.onclick = () => {
    $('autoMatch').checked = false; const c = CAT.find(x => x.id === b.dataset.id), slot = slotOf(c);
    let r = selR, l = selL;
    if (slot === 'R') r = r === c.id ? null : c.id; else l = l === c.id && RIVER ? null : c.id;
    if (RIVER) { if (c.kind === 'combo') l = null; else if (slot === 'L' && r && (CAT.find(x => x.id === r) || {}).kind === 'combo') r = null; }
    chooseScenarios(r, l, true);
  });
}
let scenWhy = 'none';
async function chooseScenarios(r, l, manual) {
  selR = r; selL = l; curScen = l || r; if (manual) scenWhy = 'manual'; renderStorms();
  const cs = [r, l].map(id => CAT.find(x => x.id === id)).filter(Boolean);
  $('mapMsg').hidden = false; $('mapMsg').textContent = 'Loading ' + (cs.map(c => c.short || c.name).join(' + ') || 'flood map') + '…';
  try { scR = r ? await loadScript(r) : null; scL = l ? await loadScript(l) : null; vR = scR ? await decodePNG(scR.value_png) : null; vL = scL ? await decodePNG(scL.value_png) : null; }
  catch (e) { scR = scL = vR = vL = null; }
  scen = mergeScen(scR, scL); vals = maxVals(vR, vL);
  $('mapMsg').hidden = true;
  if (manual) $('scenNote').innerHTML = cs.length ? `Showing ${cs.map(c => `the <b>${esc(c.name)}</b>${c.depth_in ? ` (${c.depth_in}" of rain)` : ''}`).join(' with ')}.` + (cs.length > 1 ? ' The river flood is drawn over the local storm; overlaying two runs approximates a combined event.' : '') + (cs.some(c => c.kind === 'combo') && SITE.atlas ? ' Ida high-water marks are shown for comparison.' : '') : 'No flood map selected.';
  if (SITE.atlas) toggle('hwm', cs.some(c => c.kind === 'combo' || /ida/i.test(c.id)));   // Ida high-water marks only with the Ida storm
  drawScenario(); updateBanner();
}
const chooseScenario = (id, manual) => { const c = CAT.find(x => x.id === id); return c && slotOf(c) === 'R' ? chooseScenarios(id, null, manual) : chooseScenarios(null, id, manual); };
function riverMatch(notes) {
  const P = SITE.river.points, q = {}; let any = false;
  Object.entries(P).forEach(([lid, p]) => { const n = nws[lid]; if (n && n.fcPeakQ != null) { q[p.key] = n.fcPeakQ * (p.scale || 1); any = true; } });
  if (!any) { notes.push('NWS river forecasts could not be reached.'); return null; }
  notes.push('NWS forecast crest: ' + Object.entries(P).filter(([lid, p]) => q[p.key] != null).map(([lid, p]) => `${p.short} about ${Math.round(q[p.key] / 100) / 10}k cfs`).join(', ') + '.');
  const bank = SITE.river.bankfull || {};
  if (Object.keys(bank).every(k => (q[k] || 0) < bank[k])) { notes.push('Rivers are forecast to stay within their banks.'); return null; }
  const ladder = CAT.filter(c => c.kind === 'river' && c.available && !c.event).sort((a, b) => a[Object.keys(bank)[0]] - b[Object.keys(bank)[0]]);
  const pick = ladder.find(c => Object.keys(bank).every(k => (c[k] || 0) >= (q[k] || 0))) || ladder[ladder.length - 1];
  if (pick) notes.push(`River layer: <b>${esc(pick.name)}</b>, the closest modeled level at or above the forecast.`);
  return pick;
}
function matchScenario() {
  const notes = []; let river = null, local = null; liveStorm = false;
  if (RIVER) {
    river = riverMatch(notes);
    twpKeys().forEach(k => { const s = twpStatus(k); if (!s || !s.fresh || !s.up || s.up.id === SITE.river.bankfullId) return;
      const obs = CAT.find(c => c.id === s.up.id && c.available); if (!obs) return;
      const kk = Object.keys(SITE.river.bankfull)[0];
      if (!river || obs[kk] > river[kk]) { river = obs; notes.push(`Township gauge ${esc(TWP.live.gauges[k].name)} reads ${s.stage.toFixed(1)} ft, ${s.label}, so the river layer follows the observed level: <b>${esc(obs.name)}</b>.`); } });
  }
  const r6 = live.qpf['6h_rp'] || 0, r24 = live.qpf['24h_rp'] || 0, rrp = Math.max(r6, r24);
  if (['6h', '24h', '72h'].every(k => live.qpf[k] == null)) notes.push('The NWS rain forecast is unavailable right now.');
  else if (rrp >= 2) {
    const fam = r6 >= r24 ? '6-hr' : '24-hr', rain = CAT.filter(c => c.available && c.kind === 'rain');
    let cand = rain.filter(c => c.duration === fam); if (!cand.length) cand = rain;
    local = cand.sort((a, b) => Math.abs(Math.log(a.rp / rrp)) - Math.abs(Math.log(b.rp / rrp)))[0] || null;
    if (local) notes.push(`Forecast rain is about a ${niceRP(rrp)}-year storm, so the map shows the <b>${esc(local.name)}</b>.`);
  } else if (RIVER) notes.push('Forecast rain is below a 2-year storm.');
  liveStorm = !!(river || local);
  if (!river && !local) {
    const ref = SITE.referenceStorm && CAT.find(c => c.id === SITE.referenceStorm && c.available);
    if (ref) { local = ref; notes.push((notes.length && !RIVER ? '' : 'No significant storm is forecast. ') + `The map shows the <b>${esc(ref.name)}</b> for reference. ${esc(SITE.referenceNote || '')} It switches when NWS forecasts a real storm.`); }
    else notes.push('No flooding is forecast, so no flood layer is shown. Pick one below to explore.');
  }
  return {river, local, note: notes.join(' '), example: !liveStorm && !!local};
}
let autoOnce = false;
async function applyAuto() { if (!$('autoMatch').checked) return; const m = matchScenario(); $('scenNote').innerHTML = m.note; scenWhy = m.example ? 'example' : liveStorm ? 'forecast' : 'none'; if (SIMPLE) { autoOnce = true; const nm = [m.river, m.local].filter(Boolean).map(c => c.short || c.name).join(' + '); $('scenNote').title = $('scenNote').textContent; $('scenNote').innerHTML = liveStorm ? `Matched to the NWS forecast: <b>${esc(nm)}</b>.` : m.example ? `No big storm in the forecast, so this is an example: <b>${esc(nm)}</b>.` : 'No flooding in the forecast.'; } await chooseScenarios(m.river ? m.river.id : null, m.local ? m.local.id : null, false); applyVis(); }
$('autoMatch').onchange = applyAuto;
function setView(v) {
  view = v; document.querySelectorAll('#viewSeg button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  $('viewNote').textContent = v === 'critical' ? 'Roads with 2 ft+ of water over 150 ft+ (main roads 1 ft+), crossings with 1 ft+ over the road, buildings with 3 ft+ alongside, flooding ¼ ft+ deep.'
    : 'Roads with 1 ft+ over 50 ft+, crossings with ½ ft+ over the road, buildings with 1½ ft+ alongside, flooding ¼ ft+ deep.';
  drawScenario();
}
document.querySelectorAll('#viewSeg button').forEach(b => b.onclick = () => setView(b.dataset.view));
async function depthAt(lng, lat) {
  if (tileBase) return tileDepthAt(lng, lat);
  if (!scen || !vals) return null;
  const b = scen.bounds, P = maplibregl.MercatorCoordinate, sw = P.fromLngLat([b[0][1], b[0][0]]), ne = P.fromLngLat([b[1][1], b[1][0]]), p = P.fromLngLat([lng, lat]);
  const fx = (p.x - sw.x) / (ne.x - sw.x), fy = (p.y - ne.y) / (sw.y - ne.y);
  if (fx < 0 || fx >= 1 || fy < 0 || fy >= 1) return null;
  const v = vals.d[(Math.floor(fy * vals.h) * vals.w + Math.floor(fx * vals.w)) * 4]; return v >= 250 ? 0 : v * scen.value_scale;
}
function updateKPIs() {
  if (!scen) { ['kRoads', 'kX', 'kB', 'kA'].forEach(k => $(k).textContent = '–'); return; }
  $('kRoads').textContent = new Set(scen.roads.features.filter(f => roadOK(f.properties)).map(f => f.properties.name)).size;
  $('kX').textContent = scen.crossings.features.filter(f => xingOK(f.properties)).length;
  $('kB').textContent = scen.buildings.features.filter(f => bldgOK(f.properties)).length.toLocaleString();
  if (vals) {
    let n = 0; const d = vals.d, thr = TH().depth / scen.value_scale; for (let i = 0; i < d.length; i += 4) if (d[i] < 250 && d[i] >= thr) n++;
    const b = scen.bounds, P = maplibregl.MercatorCoordinate, sw = P.fromLngLat([b[0][1], b[0][0]]), ne = P.fromLngLat([b[1][1], b[1][0]]);
    const m = 40075016.686 * Math.cos(((b[0][0] + b[1][0]) / 2) * Math.PI / 180);   // metres per mercator unit at this latitude
    const px = ((ne.x - sw.x) * m / vals.w) * ((sw.y - ne.y) * m / vals.h) * 10.7639;
    // a single storm carries its acreage from the full-detail model grids; the display grid widens narrow streams
    const st = !(scR && scL) && TH().depth === 0.25 && scen.stats && scen.stats.flooded_acres_0p5ft;
    $('kA').textContent = Math.round(st || n * px / 43560).toLocaleString();
  }
  const t = TH(), h = v => v === 0.5 ? '½' : v === 1.5 ? '1½' : String(v);
  $('kRoadsT').textContent = `roads with ${h(t.road)} ft+ of water`; $('kXT').textContent = `crossings with ${h(t.xing)} ft+ over the road`;
  $('kBT').textContent = `buildings with ${h(t.bldg)} ft+ alongside`; $('kAT').textContent = `acres under ${t.depth >= 1 ? '1' : t.depth >= .5 ? '½' : '¼'} ft+`;
}
let listTab = 'roads', listAll = false;
document.querySelectorAll('[data-list]').forEach(b => b.onclick = () => { listTab = b.dataset.list; listAll = false; if (b.classList.contains('kpi')) toggle({crossings: 'xings', buildings: 'bldg', roads: 'roads'}[listTab], true); document.querySelectorAll('#listSeg button').forEach(x => x.classList.toggle('on', x.dataset.list === listTab)); renderList(); });
const dcls = d => d >= 2 ? ['b-hi', 'Impassable'] : d >= 1 ? ['b-md', 'Hazardous'] : ['b-lo', 'Shallow'];
function fly(geom) {
  const bb = bboxOf(geom);
  if (bb[0][0] === bb[1][0] && bb[0][1] === bb[1][1]) map.flyTo({center: bb[0], zoom: 16.5, duration: 900});
  else map.fitBounds(bb, {padding: 70, maxZoom: 16.5, duration: 900});
  if (isPhone()) document.getElementById("mapWrap").scrollIntoView({behavior: "smooth"});
}
function renderList() {
  const box = $('list');
  if (!scen) { box.innerHTML = '<div class="muted">No flood map loaded.</div>'; return; }
  let rows = [];
  if (listTab === 'roads') {
    const g = {};
    scen.roads.features.filter(f => roadOK(f.properties)).forEach(f => { const p = f.properties, k = p.name; const r = g[k] = g[k] || {name: k, max: 0, len: 0, n: 0, evac: false, major: false, feats: []};
      r.major = r.major || p.major; r.evac = r.evac || p.evac; r.max = Math.max(r.max, p.max_ft); r.len += p.len_ft; r.n++; r.feats.push(f.geometry); });
    rows = Object.values(g).sort((a, b) => (b.evac - a.evac) || (b.major - a.major) || (b.max - a.max)).map(r => { const c = dcls(r.max);
      return {h: `<div><div class="nm">${esc(r.name)}${r.evac ? '<span class="tag">Evac route</span>' : ''}${r.major ? '<span class="tag blue">Main road</span>' : ''}</div><div class="meta">${r.n} spot${r.n > 1 ? 's' : ''} · about ${r.len.toLocaleString()} ft under water · ${c[1]}</div></div><span class="badge ${c[0]}">${r.max.toFixed(1)} ft</span>`, g: {type: 'GeometryCollection', geometries: r.feats}}; });
  } else if (listTab === 'crossings') {
    rows = scen.crossings.features.filter(f => xingOK(f.properties)).sort((a, b) => b.properties.overtop_ft - a.properties.overtop_ft).map(f => { const p = f.properties, o = p.overtop_ft;
      return {h: `<div><div class="nm">${esc(p.road || 'Road')} at ${esc(p.stream || 'stream')}</div><div class="meta">${esc(p.kind)} ${esc(p.id)}</div></div><span class="badge ${o > 1 ? 'b-hi' : 'b-md'}">${o.toFixed(1)} ft over</span>`, g: f.geometry}; });
  } else {
    const all = scen.buildings.features.filter(f => bldgOK(f.properties)).sort((a, b) => b.properties.max_ft - a.properties.max_ft);
    rows = all.slice(0, 200).map(f => { const p = f.properties, c = dcls(p.max_ft);
      return {h: `<div><div class="nm">${esc(p.upi && p.upi !== 'nan' ? p.upi : 'Building')}</div><div class="meta">water alongside the building</div></div><span class="badge ${c[0]}">${p.max_ft.toFixed(1)} ft</span>`, g: f.geometry}; });
    if (all.length > 200) rows.push({h: `<div class="fine">Showing the deepest 200 of ${all.length.toLocaleString()}.</div>`});
  }
  box.innerHTML = rows.length ? '' : '<div class="muted">None for this storm at this setting.</div>';
  const cap = listAll ? rows.length : 8;
  rows.slice(0, cap).forEach(r => { const d = document.createElement(r.g ? 'button' : 'div'); d.className = r.g ? 'item' : ''; d.innerHTML = r.h; if (r.g) d.onclick = () => fly(r.g); box.appendChild(d); });
  if (rows.length > 8) { const m = document.createElement('button'); m.className = 'linkbtn more'; m.textContent = listAll ? 'Show fewer' : `Show all ${rows.filter(r => r.g).length.toLocaleString()}`; m.onclick = () => { listAll = !listAll; renderList(); }; box.appendChild(m); }
}

// ------------------------------------------------------------------ NWS flood-stage maps (River gauges tab)
let GM = null, curGauge = null, gStage = null, gVals = {};
const GAUGE_ORDER = SITE.gaugeOrder;
const GBASE = SITE.gaugeBase || '';
const gaugesMeta = (SITE.gaugeMaps ? fetch(SITE.gaugeMaps + '?v=' + SITE.v) : Promise.reject()).then(r => r.json()).then(j => (GM = j)).catch(() => null);
function catOf(stage, cats) { let c = 'normal'; CATS.forEach(k => { if (cats[k] && stage >= cats[k].stage) c = k; }); return c; }
function liveStage(lid) { const g = GM && GM[lid] && gauges['USGS-' + GM[lid].usgs]; return g && g.stage != null ? g.stage : (nws[lid] && nws[lid].obs != null ? nws[lid].obs : null); }
function fcatURL(lid, stage) {
  const v = gVals[lid], m = GM[lid]; if (!v) return BLANK;
  const c = document.createElement('canvas'); c.width = v.w; c.height = v.h;
  const off = m.offset || 0, x = c.getContext('2d'), img = x.createImageData(v.w, v.h), d = v.d, o = img.data, S = Math.round((stage - off) * 10);
  const a = (m.cats.action.stage - off) * 10, mi = (m.cats.minor.stage - off) * 10, mo = (m.cats.moderate.stage - off) * 10, ma = (m.cats.major.stage - off) * 10, lo = (m.stage_min - off) * 10 + 2;
  const C = [CATRGB.channel, CATRGB.action, CATRGB.minor, CATRGB.moderate, CATRGB.major, CATRGB.record];
  for (let i = 0; i < d.length; i += 4) {
    const t = d[i]; if (t === 255 || t > S) continue;
    const k = t <= lo ? 0 : t <= a ? 1 : t <= mi ? 2 : t <= mo ? 3 : t <= ma ? 4 : 5;
    const col = C[k]; o[i] = col[0]; o[i + 1] = col[1]; o[i + 2] = col[2]; o[i + 3] = k === 0 ? 170 : 205;
  }
  x.putImageData(img, 0, 0); return c.toDataURL();
}
let drawPending = false;
function drawFcat() {
  if (drawPending) return; drawPending = true;
  requestAnimationFrame(() => { drawPending = false; if (!curGauge || !GM) return;
    map.getSource('fcat').updateImage({url: fcatURL(curGauge, gStage), coordinates: corners(GM[curGauge].bounds)}); });
}
async function pickGauge(lid, fit) {
  await gaugesMeta; if (!GM || !GM[lid]) return;
  curGauge = lid; const m = GM[lid];
  if (!gVals[lid]) gVals[lid] = await decodePNG(GBASE + m.img + '?v=' + SITE.v);
  const now = liveStage(lid);
  gStage = Math.min(m.stage_max, Math.max(m.stage_min, now != null && now >= m.cats.action.stage ? now : m.cats.minor.stage));
  map.getSource('reach').setData((m.reach || []).length > 1 ? {type: 'Feature', geometry: {type: 'LineString', coordinates: m.reach.map(p => [p[0], p[1]])}, properties: {}} : EMPTY);
  applyVis(); renderGaugePick(); renderGaugeDetail(); drawFcat();
  if (fit) { const b = m.bounds; map.fitBounds([[b[0][1], b[0][0]], [b[1][1], b[1][0]]], {padding: isPhone() ? 20 : 60, duration: 900, pitch: is3d ? 55 : 0}); }
}
function gaugeRow(lid, cls) {
  const m = GM[lid], s = liveStage(lid), c = s != null ? catOf(s, m.cats) : 'none', fc = nws[lid] && nws[lid].fcPeak;
  const nm = m.name.replace(/West Branch Brandywine Creek|East Branch Brandywine Creek|Brandywine Creek/, x => x.includes('West') ? 'West Branch' : x.includes('East') ? 'East Branch' : 'Brandywine');
  return `<button class="grow ${cls || ''}" data-g="${lid}"><div><div class="nm">${esc(nm)}</div><div class="meta">Flood stage ${m.cats.minor.stage} ft${fc != null && isFinite(fc) ? ` · forecast crest ${fc.toFixed(1)} ft` : ''}</div></div>
    <div class="rt"><div class="st">${s != null ? s.toFixed(1) + ' ft' : '–'}</div><span class="cat ${c === 'normal' ? '' : c}">${c === 'normal' ? 'Normal' : c === 'none' ? 'No data' : CATNAME[c]}</span></div></button>`;
}
function wireTwp(box) { box.querySelectorAll('[data-twp]').forEach(b => b.onclick = () => showTwp(b.dataset.twp)); }
function renderGaugePick() {
  const tw = twpKeys().map(twpRow).join(''), link = SITE.gaugeLink ? `<a class="grow" href="${SITE.gaugeLink[0]}"><div><div class="nm">${esc(SITE.gaugeLink[1])}</div><div class="meta">${esc(SITE.gaugeLink[2] || '')}</div></div></a>` : '';
  if (!GM) { $('gpick').innerHTML = (tw || '') + link || '<div class="muted">No flood-stage gauges for this area.</div>'; wireTwp($('gpick')); return; }
  $('gpick').innerHTML = (WS ? `<button class="grow ws ${curGauge ? '' : 'on'}" id="gWs"><div><div class="nm">${esc(SITE.wsLabel)}</div><div class="meta">Every area colored by its gauge's NWS flood levels</div></div></button>` : '') + GAUGE_ORDER.filter(l => GM[l]).map(l => gaugeRow(l, l === curGauge ? 'on' : '')).join('') + tw + link;
  const toTop = () => { if (SIMPLE && isPhone()) return scrollTo({top: 0, behavior: 'smooth'}); if (SIMPLE) { const r = $('gdetail').getBoundingClientRect(); if (r.top < 0 || r.top > innerHeight * .6) $('gdetail').scrollIntoView({block: 'start', behavior: 'smooth'}); } };
  $('gpick').querySelectorAll('[data-g]').forEach(b => b.onclick = async () => { await pickGauge(b.dataset.g, true); toTop(); });
  if ($('gWs')) $('gWs').onclick = async () => { await showWatershed(false); toTop(); };
  wireTwp($('gpick'));
}
function renderNowGauges() {
  const tw = twpKeys().map(twpRow).join('');
  $('nowGauges').innerHTML = (GM ? GAUGE_ORDER.filter(l => GM[l]).map(l => gaugeRow(l)).join('') : '') + tw || '<div class="muted">No river gauges with NWS flood stages here.</div>';
  $('nowGauges').querySelectorAll('[data-g]').forEach(b => b.onclick = () => { if (SINGLE) { const m = GM[b.dataset.g], g = gauges['USGS-' + m.usgs], ll = g ? [g.lon, g.lat] : [m.lon, m.lat]; map.easeTo({center: ll, zoom: Math.max(map.getZoom(), 13), offset: [0, Math.min(220, map.getContainer().clientHeight * 0.3)]}); gaugePopup('USGS-' + m.usgs, ll); return; } setTab('gauges'); pickGauge(b.dataset.g, true); });
  wireTwp($('nowGauges'));
}

// ---- whole-watershed NWS flood-level map: every area colored by the NWS level (at its governing gauge) at which it first floods
let WS = null, wsVals = null, wsMode = 'all', wsFitted = false;
const wsMeta = (SITE.watershed ? fetch(SITE.watershed + '?v=' + SITE.v) : Promise.reject()).then(r => r.json()).then(j => (WS = j)).catch(() => null);
const WS_RGB = [null, CATRGB.action, CATRGB.minor, CATRGB.moderate, CATRGB.major, CATRGB.record];
const levelOf = (gi, stage) => stage == null || !isFinite(stage) ? 0 : WS.levels[gi].filter(v => stage >= v).length;
function wsLimit(gi) {
  const lid = WS.gauges[gi];
  if (wsMode === 'all') return 5;
  if (wsMode === 'now') return levelOf(gi, liveStage(lid));
  if (wsMode === 'fc') { const f = nws[lid] && nws[lid].fcPeak; return levelOf(gi, f != null && isFinite(f) ? Math.max(f, liveStage(lid) || 0) : liveStage(lid)); }
  return +wsMode;      // '1'..'4': every gauge at that NWS level
}
function drawWs() {
  if (!WS || !wsVals) return;
  const lim = WS.gauges.map((g, i) => wsLimit(i));
  if (WS.tiles) { const src = map.getSource('wshedT'); if (src) src.setTiles([`wsl://${GBASE}${WS.tiles}/{z}/{x}/{y}.png?l=${lim.join(',')}`]); wsNoteUpd(lim); return; }
  const c = document.createElement('canvas'); c.width = wsVals.w; c.height = wsVals.h;
  const x = c.getContext('2d'), img = x.createImageData(wsVals.w, wsVals.h), d = wsVals.d, o = img.data;
  const K = 4, W2 = Math.ceil(wsVals.w / K), H2 = Math.ceil(wsVals.h / K), low = new Uint8Array(W2 * H2);   // overview: lowest level in each 4x4 block
  for (let i = 0, px = 0; i < d.length; i += 4, px++) { const L = d[i]; if (!L || L > 5) continue; const z = d[i + 1]; if (z > 4 || L > lim[z]) continue; const col = WS_RGB[L]; o[i] = col[0]; o[i + 1] = col[1]; o[i + 2] = col[2]; o[i + 3] = 215;
    const b = ((px / wsVals.w | 0) / K | 0) * W2 + ((px % wsVals.w) / K | 0); if (!low[b] || L < low[b]) low[b] = L; }
  x.putImageData(img, 0, 0);
  map.getSource('wshed').updateImage({url: c.toDataURL(), coordinates: corners(WS.bounds)});
  const c2 = document.createElement('canvas'); c2.width = W2; c2.height = H2; const x2 = c2.getContext('2d'), im2 = x2.createImageData(W2, H2), o2 = im2.data;
  for (let b = 0; b < low.length; b++) { const L = low[b]; if (!L) continue; const col = WS_RGB[L]; o2[b * 4] = col[0]; o2[b * 4 + 1] = col[1]; o2[b * 4 + 2] = col[2]; o2[b * 4 + 3] = 235; }
  x2.putImageData(im2, 0, 0); map.getSource('wshed2').updateImage({url: c2.toDataURL(), coordinates: corners(WS.bounds)});
  wsNoteUpd(lim);
}
function wsNoteUpd(lim) {
  const n = lim.filter(v => v > 0).length;
  if ($('wsNote')) $('wsNote').innerHTML = wsMode === 'now' ? (n ? `Showing flooding up to each gauge's current level.` : 'Every gauge is below its NWS Action level right now, so nothing is shaded.') :
    wsMode === 'fc' ? (n ? 'Showing flooding up to each gauge’s NWS forecast crest (or its current level where higher).' : 'No gauge is forecast to reach its NWS Action level.') : '';
}
async function showWatershed(fit) {
  curGauge = null; await Promise.all([wsMeta, gaugesMeta]); if (!WS) return;
  if (!wsVals) wsVals = await decodePNG(GBASE + WS.img + '?v=' + SITE.v);
  renderGaugePick();
  const modes = [['all', 'Every level'], ['now', 'Now'], ['fc', 'NWS forecast']];
  $('gdetail').innerHTML = `<div class="gd"><div class="gd-h"><div><h3>${esc(SITE.wsLabel)}</h3><div class="meta">Each place takes the NWS levels of the gauge it drains past</div></div></div>
    <div class="quick" id="wsModes">${modes.map(([k, t]) => `<button class="chip${k === wsMode ? ' on' : ''}" data-ws="${k}">${t}</button>`).join('')}<select class="chip lvsel${/^\d$/.test(wsMode) ? ' on' : ''}" id="wsLevel" aria-label="Show every area at one NWS level"><option value="">Pick a level…</option>${['Action', 'Minor', 'Moderate', 'Major'].map((t, i) => `<option value="${i + 1}"${wsMode === String(i + 1) ? ' selected' : ''}>All at ${t}</option>`).join('')}</select></div>
    <p class="note" id="wsNote"></p>
    <${SIMPLE ? 'details class="conf"><summary>How to read this map</summary' : 'div class="conf"'}>Colors show the NWS level, at the governing gauge, at which each place first gets wet. ${SITE.wsNote} ${WS.creek ? 'Only flooding connected to a creek or river is shown; street and yard ponding from heavy rain is on the Storm flooding view. ' : ''}Between our design-storm runs the water surface is interpolated, so the map treats a storm as even across each gauge's area. Real storms vary, and each gauge's NWS levels stand for a different size of flood, so compare colors within an area, not between areas.</${SIMPLE ? 'details' : 'div'}></div>`;
  $('wsModes').querySelectorAll('[data-ws]').forEach(b => b.onclick = () => { wsMode = b.dataset.ws; $('wsModes').querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); $('wsLevel').value = ''; drawWs(); });
  $('wsLevel').onchange = () => { if (!$('wsLevel').value) return; wsMode = $('wsLevel').value; $('wsModes').querySelectorAll('[data-ws]').forEach(x => x.classList.remove('on')); $('wsLevel').classList.add('on'); drawWs(); };
  applyVis(); drawWs(); renderLegend();
  if (fit && !wsFitted) { wsFitted = true; const b = WS.bounds; map.fitBounds(SITE.wsFit || [[b[0][1], b[0][0]], [b[1][1], b[1][0]]], {padding: isPhone() ? 10 : 40, duration: 900, pitch: 0, bearing: 0}); }
}
const RUNNAME = {p03: '10-yr 6-hr', p14: '10-yr 24-hr', p17: '100-yr', p19w: 'Ida'};
function confidence(m, s) {
  const [lo, hi] = m.model_range;
  if (s < lo - 0.05) return `<b>Scaled</b> from the smallest model run, which reaches ${lo.toFixed(1)} ft here. Lower stages carry more uncertainty.`;
  if (s > hi + 0.3) return `<b>Beyond the model runs</b> (highest reaches ${hi.toFixed(1)} ft here). The extent is a rough projection.`;
  return `<b>Interpolated</b> between model runs that reach ${Object.entries(m.run_stage).map(([k, v]) => `${v.toFixed(1)} ft (${RUNNAME[k] || LADDER_NAME[k] || k})`).join(', ')}.`;
}
function renderGaugeDetail() {
  const lid = curGauge, m = GM[lid]; if (!m) return;
  const span = m.stage_max - m.stage_min, pct = v => ((v - m.stage_min) / span * 100);
  const now = liveStage(lid), fc = nws[lid] && nws[lid].fcPeak, rec = m.crests[0];
  const cutoffs = [m.stage_min, ...CATS.map(k => m.cats[k].stage), m.stage_max];
  const colors = ['#cfe3f1', CATC.action, CATC.minor, CATC.moderate, CATC.major];
  const bands = cutoffs.slice(0, -1).map((v, i) => `<span class="band" style="left:${pct(v)}%;width:${pct(cutoffs[i + 1]) - pct(v)}%;background:${colors[i]}"></span>`).join('');
  const mk = (v, cls, t) => v == null || !isFinite(v) || v < m.stage_min || v > m.stage_max ? '' : `<span class="mk ${cls}" style="left:${pct(v)}%">${t}</span>`;
  const ticks = []; for (let t = Math.ceil(m.stage_min / 2) * 2; t <= m.stage_max; t += 2) ticks.push(`<span>${t}</span>`);
  $('gdetail').innerHTML = `<div class="gd">${WS ? `<button class="gback" id="gBack" aria-label="Back to the ${esc(SITE.wsLabel.toLowerCase())} map"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>${esc(SITE.wsLabel)}</button>` : ''}
    <div class="gd-h"><div><h3>${esc(m.name)}</h3><div class="meta">USGS ${m.usgs} · NWS ${lid}${now != null ? ` · now ${now.toFixed(1)} ft` : ''}</div></div></div>
    <div class="stagebig"><b id="gsVal">${gStage.toFixed(1)} ft</b><span id="gsCat"></span></div>
    <div class="staff">${bands}${mk(now, 'now', 'Now')}${mk(fc, 'fc', 'Forecast')}${mk(rec && rec.stage, 'rec', rec ? 'Record ' + rec.date.slice(0, 4) : '')}
      <input type="range" id="gsR" min="${m.stage_min}" max="${m.stage_max}" step="0.1" value="${gStage}" aria-label="River level at the gauge, feet"></div>
    <div class="ticks">${ticks.join('')}</div>
    <div class="catrow">${CATS.map(k => `<button class="catbtn ${k}" data-st="${m.cats[k].stage}">${CATNAME[k]}<small>${m.cats[k].stage} ft</small></button>`).join('')}</div>
    <div class="quick">${now != null ? `<button class="chip" data-st="${now}">Now ${now.toFixed(1)} ft</button>` : ''}${fc != null && isFinite(fc) ? `<button class="chip" data-st="${fc}">NWS forecast crest ${fc.toFixed(1)} ft</button>` : ''}${rec ? `<button class="chip" data-st="${rec.stage}">Record ${rec.stage.toFixed(1)} ft (${rec.date.slice(0, 4)})</button>` : ''}</div>
    <div class="conf" id="gsConf"></div>
    ${m.impacts.length ? `<ul class="impacts" id="gsImp">${m.impacts.slice().sort((a, b) => b.stage - a.stage).map(i => `<li data-s="${i.stage}" style="--c:${CATC[catOf(i.stage, m.cats)] || CATC.action}"><b>${i.stage} ft</b><span>${esc(i.text)}</span></li>`).join('')}</ul><p class="fine">Impact statements from the National Weather Service.</p>` : '<p class="fine">NWS has not published impact statements for this gauge.</p>'}
    <div class="crests">Highest crests: ${m.crests.slice(0, 4).map(c => `${c.stage.toFixed(1)} ft (${c.date.slice(0, 4)})`).join(', ')}</div>
    <div class="links"><a href="https://water.noaa.gov/gauges/${lid.toLowerCase()}" target="_blank" rel="noopener">NOAA forecast and hydrograph</a><a href="https://waterdata.usgs.gov/monitoring-location/${m.usgs}/" target="_blank" rel="noopener">USGS gauge page</a></div>
  </div>`;
  if ($('gBack')) $('gBack').onclick = async () => { await showWatershed(false); if (SIMPLE && isPhone()) scrollTo({top: 0, behavior: 'smooth'}); };
  const r = $('gsR'); r.oninput = () => setStage(+r.value);
  $('gdetail').querySelectorAll('[data-st]').forEach(b => b.onclick = () => setStage(+b.dataset.st));
  setStage(gStage);
}
function setStage(s) {
  const m = GM[curGauge]; gStage = Math.min(m.stage_max, Math.max(m.stage_min, Math.round(s * 10) / 10));
  const r = $('gsR'); if (r && +r.value !== gStage) r.value = gStage;
  const c = catOf(gStage, m.cats);
  $('gsVal').textContent = gStage.toFixed(1) + ' ft';
  $('gsCat').innerHTML = c === 'normal' ? 'below flood stages' : `<span class="cat ${c}">${CATNAME[c]} flooding</span>`.replace('Action flooding', 'Action stage');
  $('gsConf').innerHTML = confidence(m, gStage) + ' Lidar shows bare ground, so bridges and buildings are not barriers.';
  document.querySelectorAll('#gsImp li').forEach(li => li.classList.toggle('hit', +li.dataset.s <= gStage));
  document.querySelectorAll('.catbtn').forEach(b => b.classList.toggle('on', Math.abs(+b.dataset.st - gStage) < .05));
  drawFcat(); renderLegend();
}

// ------------------------------------------------------------------ Ida high-water marks
let hwmLoaded = false;
function loadHwm() {
  if (hwmLoaded) return; hwmLoaded = true;
  getJSON(ATLAS + 'data/ida_hwms.json').then(a => map.getSource('hwm').setData({type: 'FeatureCollection', features: a.map(h => ({type: 'Feature', geometry: {type: 'Point', coordinates: [h.lon, h.lat]}, properties: Object.assign({}, h, {ph: JSON.stringify(h.ph || []), photo: !!(h.ph && h.ph.length)})}))})).catch(() => {});
  getJSON(ATLAS + 'data/usgs_ida_extent.geojson').then(g => map.getSource('usgsIda').setData(g)).catch(() => {});
}
function hwmHTML(h) {
  const ph = JSON.parse(h.ph || '[]').slice(0, 2).map(i => `<a href="${ATLAS}photos/ida/${i}.jpg" target="_blank" rel="noopener"><img src="${ATLAS}photos/ida/${i}.jpg" alt="USGS field photo of the high-water mark" loading="lazy"></a>`).join('');
  const diff = h.mod != null && h.elev != null ? h.mod - h.elev : null;
  return `<div class="pp">${ph ? `<div class="pp-photo">${ph}</div>` : ''}<div class="pp-t">${esc(h.place || h.stream)}</div>
    ${h.hag ? `<div class="pp-big">${(+h.hag).toFixed(1)} ft</div><div class="pp-m">of water above the ground during Ida</div>` : ''}
    <table>${h.elev != null ? `<tr><td>Surveyed water level</td><td>${(+h.elev).toFixed(1)} ft NAVD88</td></tr>` : ''}${diff != null ? `<tr><td>Model, Ida best match</td><td>${(+h.mod).toFixed(1)} ft (${diff > 0 ? '+' : ''}${diff.toFixed(1)})</td></tr>` : ''}
    <tr><td>Mark quality</td><td>${esc(h.q)}</td></tr></table>
    <p class="pp-m" style="margin:6px 0 0">USGS mark ${esc(h.id)}${JSON.parse(h.ph || '[]').length ? ', photo by USGS field crew, Sept 2021' : ''}. <a href="https://www.sciencebase.gov/catalog/item/63a32236d34e176674f520be" target="_blank" rel="noopener">Data</a></p></div>`;
}

// ------------------------------------------------------------------ legend
let legendOpen = !isPhone();
function renderLegend() {
  const p = [];
  if (tab === 'gauges' && !curGauge && WS) {
    p.push(`<div class="lg"><div class="lg-t">First floods at<button id="lgT" aria-label="Collapse legend">${legendOpen ? '–' : '+'}</button></div>${legendOpen ? `
      ${CATS.map(k => `<div class="lg-r"><i style="background:${CATC[k]}"></i>${CATNAME[k]}</div>`).join('')}<div class="lg-r"><i style="background:${CATC.record}"></i>Record crest</div>
      <div class="lg-n">NWS level at the gauge that governs each area.</div>` : ''}</div>`);
  } else if (tab === 'gauges' && curGauge && GM) {
    const m = GM[curGauge];
    p.push(`<div class="lg"><div class="lg-t">Flooding by NWS stage<button id="lgT" aria-label="Collapse legend">${legendOpen ? '–' : '+'}</button></div>${legendOpen ? `
      ${CATS.map(k => `<div class="lg-r"><i style="background:${CATC[k]}"></i>${CATNAME[k]} (${m.cats[k].stage} ft)</div>`).join('')}
      <div class="lg-r"><i style="background:${CATC.record}"></i>Above major</div><div class="lg-r"><i style="background:${CATC.channel}"></i>River channel</div>
      <div class="lg-n">Each color is the stage at which that ground first gets wet.</div>` : ''}</div>`);
  } else {
    if (state.flood && scen && allowed('flood')) p.push(`<div class="lg"><div class="lg-t">Flood depth<button id="lgT" aria-label="Collapse legend">${legendOpen ? '–' : '+'}</button></div>${legendOpen ? `
      <div class="ramp">${['#add8f0', '#74b4e6', '#3182ce', '#145ab4', '#08308c', '#3c0a6e'].map(c => `<i style="background:${c}"></i>`).join('')}</div><div class="rampl"><span>¼</span><span>½</span><span>1</span><span>2</span><span>3</span><span>5+ ft</span></div>
      ${state.roads ? '<div class="lg-r"><i style="background:#e0352b"></i>Road 2 ft+ · <i style="background:#f08a24;margin-left:4px"></i>1–2 ft</div>' : ''}
      ${state.xings ? '<div class="lg-r"><i class="dot" style="background:#e0352b"></i>Crossing over-topped</div>' : ''}
      ${state.bldg ? '<div class="lg-r"><i style="background:#f97316"></i>Building with water alongside</div>' : ''}
      <div class="lg-n">Tap the map to read the depth.</div>` : ''}</div>`);
    if (legendOpen && state.hwm) p.push('<div class="lg"><div class="lg-r"><i class="dot" style="background:#ff7043"></i>Ida high-water mark with photo</div></div>');
    if (legendOpen && (state.radar || state.loop)) p.push(`<div class="lg"><div class="lg-t">Radar</div><div class="ramp">${['#04e9e7', '#02b902', '#fdf802', '#fd9500', '#fd0000', '#bc0000', '#f800fd'].map(c => `<i style="background:${c}"></i>`).join('')}</div><div class="rampl"><span>light</span><span>heavy</span></div></div>`);
    if (legendOpen && state.qpf) p.push(`<div class="lg"><div class="lg-t">Forecast rain</div><div class="ramp">${['#7fff00', '#008b00', '#104e8b', '#1e90ff', '#8968cd', '#8b008b', '#ff0000'].map(c => `<i style="background:${c}"></i>`).join('')}</div><div class="rampl"><span>0.01"</span><span>1"</span><span>3"+</span></div></div>`);
    if (legendOpen && state.fema) p.push('<div class="lg"><div class="lg-t">FEMA flood zones</div><div class="lg-n"><span class="sw" style="background:#00aad7"></span> 100-year (1%) <span class="sw" style="background:#f09128"></span> 500-year (0.2%) <span class="sw" style="background:#cd283c"></span> floodway</div></div>');
  }
  $('legend').innerHTML = p.join('');
  const t = $('lgT'); if (t) t.onclick = () => { legendOpen = !legendOpen; renderLegend(); };
}

// ------------------------------------------------------------------ live data
const live = {qpf: {}, alerts: []};
// ---- rain that fell: USGS rain gauges, summed back from now, averaged over the gauges in SITE.rainGauges
let pastRainAt = 0;
async function loadPastRain() {
  const now = Date.now(), H = 36e5, ids = SITE.rainGauges || []; if (now - pastRainAt < 14 * 6e4) return;   // gauges report every 15 min
  const show = (id, v) => $(id).querySelector('.v').textContent = v == null ? 'n/a' : fmtIn(v), rows = [['past1', 24], ['past3', 72], ['past7', 168]];
  try {
    const q = new URLSearchParams({f: 'json', monitoring_location_id: ids.map(g => 'USGS-' + g.id).join(','), parameter_code: '00045', time: `${new Date(now - 168 * H).toISOString()}/${new Date(now).toISOString()}`, limit: '20000', skipGeometry: 'true', properties: 'time,value,monitoring_location_id'});
    const at = {}; ((await getJSON(`${USGS}continuous/items?${q}`)).features || []).forEach(({properties: p}) => { const x = parseFloat(p.value); if (x >= 0) (at[p.monitoring_location_id] = at[p.monitoring_location_id] || new Map()).set(Date.parse(p.time), x); });
    const used = new Set();
    rows.forEach(([el, h]) => {
      const sums = ids.map(g => {
        const v = [...(at['USGS-' + g.id] || [])].filter(([t]) => t > now - h * H);
        // skip a gauge that has stopped reporting or has gaps, because its total would read low
        if (!v.length || Math.max(...v.map(r => r[0])) < now - 3 * H || new Set(v.map(r => Math.floor(r[0] / H))).size < .9 * h) return null;
        used.add(g); return v.reduce((a, r) => a + r[1], 0);
      }).filter(x => x != null);
      show(el, sums.length ? sums.reduce((a, b) => a + b, 0) / sums.length : null);
    });
    $('pastNote').textContent = used.size ? `Fallen: ${used.size > 1 ? 'average of the USGS rain gauges' : 'USGS rain gauge'} at ${ids.filter(g => used.has(g)).map(g => g.name).join(', ').replace(/, ([^,]*)$/, ' and $1')}.` : 'The USGS rain gauges are unavailable right now.';
    if (used.size) pastRainAt = now;
  } catch (e) { rows.forEach(([el]) => show(el, null)); $('pastNote').textContent = 'The USGS rain gauges are unavailable right now.'; }
}
// ---- forecast rain, counted from now. The NWS local forecast grid gives amounts for about 3 days. The WPC national map
// fills in past its end (6-hour blocks) and gives the 7-day total. WPC amounts are map steps (0.10, 0.25, 0.50...), so those are approximate.
async function nwsRain() {
  const pt = await getJSON(`https://api.weather.gov/points/${CENTER[0].toFixed(4)},${CENTER[1].toFixed(4)}`), p = (await getJSON(pt.properties.forecastGridData)).properties;
  const segs = p.quantitativePrecipitation.values.map(x => {
    const [a, d] = x.validTime.split('/'), m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?)?$/.exec(d), t = Date.parse(a);
    return {a: t, b: t + ((+m[1] || 0) * 24 + (+m[2] || 0)) * 36e5, v: (x.value || 0) / 25.4};   // mm to inches
  });
  if (!segs.length) throw new Error('no rain forecast'); return {segs, issued: Date.parse(p.updateTime), end: Math.max(...segs.map(s => s.b))};
}
async function wpcRain() {
  const [y, x] = CENTER, q = new URLSearchParams({geometry: `${x},${y}`, geometryType: 'esriGeometryPoint', sr: '4326', layers: 'all:11,13,14,15,16,17,18,19,20,21,22,23,24,25', tolerance: '0', mapExtent: [x - .1, y - .1, x + .1, y + .1].join(), imageDisplay: '400,400,96', returnGeometry: 'false', f: 'json'});
  const j = await getJSON(`${QPF}/identify?${q}`); if (!Array.isArray(j.results)) throw new Error('no answer');
  const utc = s => Date.parse(s.replace(' ', 'T') + 'Z'), all = j.results.map(({layerId, attributes: r}) => ({layerId, a: utc(r['Start Time']), b: utc(r['End Time']), v: +r.QPF}));
  const week = all.find(r => r.layerId === 11) || null, segs = all.filter(r => r.layerId !== 11);
  // no 7-day area here means no rain in the next 7 days. The 6-hour blocks run to 72 hours after the 7-day map starts.
  return {segs, week, end: week ? week.a + 72 * 36e5 : segs.length ? Math.max(...segs.map(s => s.b)) : Infinity};
}
async function loadQpf() {
  const H = 36e5, now = Date.now(), when = t => new Date(t).toLocaleString([], {weekday: 'short', hour: 'numeric', minute: '2-digit'});
  const [nws, wpc] = await Promise.all([nwsRain, wpcRain].map(f => f().catch(() => new Promise(r => setTimeout(r, 2000)).then(f)).catch(() => null)));   // these services drop a request now and then
  const from = nws ? nws.end : -Infinity, segs = [...(nws ? nws.segs : []), ...(wpc ? wpc.segs : []).map(s => ({a: Math.max(s.a, from), b: s.b, v: s.b > s.a ? s.v * (s.b - Math.max(s.a, from)) / (s.b - s.a) : 0})).filter(s => s.b > s.a)];
  const end = Math.max(nws ? nws.end : 0, wpc ? wpc.end : 0);
  const rain = (t0, t1) => segs.reduce((sum, s) => sum + s.v * Math.max(0, Math.min(s.b, t1) - Math.max(s.a, t0)) / (s.b - s.a), 0);
  const total = {}; [6, 24, 72].forEach(h => total[h] = end >= now + (h - (h === 72 ? 24 : 0)) * H ? rain(now, now + h * H) : null);
  // the 7-day map starts at a set hour, so add the rain due before it starts, or take off the part already past
  const w = wpc && wpc.week; total[168] = !wpc ? null : Math.max(total[72] || 0, w ? w.v + (now < w.a ? rain(now, w.a) : -rain(w.a, now)) : 0);
  [['6h', 6, '6-hr', 'qpf6'], ['24h', 24, '24-hr', 'qpf24'], ['72h', 72, '3-day', 'qpf72'], ['168h', 168, '7-day', 'qpf168']].forEach(([k, h, dur, el]) => {
    const v = total[h], rp = returnPeriod(v, dur); live.qpf[k] = v; live.qpf[k + '_rp'] = rp ? rp.rp : 0;
    $(el).querySelector('.v').textContent = v == null ? 'n/a' : (h === 168 && v >= .005 ? '~' : '') + fmtIn(v); $(el).querySelector('.rp').textContent = v >= .05 && rp ? rp.label : '';
  });
  $('qpfIssued').textContent = !nws && !wpc ? '' : `${nws ? `NWS local forecast updated ${when(nws.issued)}.` : 'NWS local forecast unavailable, so these are approximate, from the NWS national rain map.'}${total[72] != null && end < now + 71 * H ? ` The 3-day total runs only to ${when(end)}.` : ''}`;
}
async function loadAlerts() {
  try { const j = await getJSON(`https://api.weather.gov/alerts/active?point=${CENTER[0].toFixed(4)},${CENTER[1].toFixed(4)}`, {headers: {Accept: 'application/geo+json'}});
    live.alerts = j.features || []; map.getSource('alerts').setData({type: 'FeatureCollection', features: live.alerts.filter(f => f.geometry).map(f => ({type: 'Feature', geometry: f.geometry, properties: {event: f.properties.event, headline: f.properties.headline}}))});
  } catch (e) { live.alerts = null; }
  const box = $('alerts');
  box.innerHTML = live.alerts == null ? '<p class="fine">Could not reach NWS alerts.</p>' : live.alerts.map(f => { const p = f.properties, until = p.ends || p.expires;
    return `<div class="alert ${/warning/i.test(p.event) ? '' : 'minor'}"><b>${esc(p.event)}</b><span class="when">${until ? 'until ' + new Date(until).toLocaleString([], {weekday: 'short', hour: 'numeric', minute: '2-digit'}) : ''}</span><div>${esc(p.headline || '')}</div></div>`; }).join('');
}
function computeStatus() {
  const al = live.alerts || [], ff = al.filter(f => FLOOD_EVENTS.test(f.properties.event));
  const warn = ff.some(f => /warning/i.test(f.properties.event)), watch = ff.some(f => /watch|advisory|statement/i.test(f.properties.event));
  const rp = Math.max(live.qpf['6h_rp'] || 0, live.qpf['24h_rp'] || 0, live.qpf['72h_rp'] || 0), q6 = live.qpf['6h'] || 0, q24 = live.qpf['24h'] || 0;
  const rivers = GM ? GAUGE_ORDER.filter(l => GM[l]).map(l => { const s = liveStage(l); return s != null ? catOf(s, GM[l].cats) : 'normal'; }) : [];
  const riverWorst = ['major', 'moderate', 'minor', 'action'].find(c => rivers.includes(c));
  let lvl = 'low', title = 'No flooding expected', why = [];
  if (q6 >= .5 || q24 >= 1 || riverWorst === 'action') { lvl = 'watch'; title = riverWorst === 'action' ? 'Rivers are running high' : 'Rain in the forecast'; }
  if (watch || rp >= 2 || riverWorst === 'minor') { lvl = 'elev'; title = 'Flooding possible'; }
  if (warn || rp >= 10 || riverWorst === 'moderate' || riverWorst === 'major') { lvl = 'high'; title = riverWorst && riverWorst !== 'action' && riverWorst !== 'minor' ? 'River flooding under way' : 'Flooding likely'; }
  if (ff.length) why.push(ff.map(f => f.properties.event).join(', ') + ' in effect.');
  if (riverWorst) why.push(`At least one river gauge is at ${riverWorst} stage.`);
  if (rp >= 1) why.push(`Forecast rain is about a ${niceRP(rp)}-year storm.`);
  else if (['6h', '24h', '72h'].every(k => live.qpf[k] == null)) why.push('The NWS rain forecast is unavailable right now.');
  else if (!riverWorst) why.push(Math.max(q6, q24) > 0 ? `Up to ${Math.max(q6, q24).toFixed(2)}" of rain forecast in the next ${q24 >= q6 ? '24' : '6'} hours, less than a 1-year storm. Rivers are below flood stages.` : 'No significant rain in the NWS forecast, and rivers are below flood stages.');
  const el = $('level'); el.className = 'pill ' + lvl; el.textContent = {low: 'Normal', watch: 'Watch', elev: 'Elevated', high: 'High'}[lvl];
  $('levelTitle').textContent = title; $('levelWhy').textContent = why.join(' ');
  // shared Flood Atlas bar: color the stage strip to match this card
  if (window.FloodAtlas) window.FloodAtlas.stage({low: 'normal', watch: 'action', elev: 'minor', high: riverWorst === 'major' ? 'major' : 'moderate'}[lvl]);
}

// gauges: USGS live readings + NWS flood categories and forecasts
const gauges = {}, nws = {};
async function loadGauges() {
  const [x0, y0, x1, y1] = GAUGE_BBOX;
  try {
    const [lc, ml] = await Promise.all([
      getJSON(`${USGS}latest-continuous/items?f=json&bbox=${x0},${y0},${x1},${y1}&parameter_code=00065,00060&limit=500`),
      getJSON(`${USGS}monitoring-locations/items?f=json&bbox=${x0},${y0},${x1},${y1}&site_type_code=ST&limit=500&properties=monitoring_location_name`).catch(() => ({features: []}))]);
    const names = {}; (ml.features || []).forEach(f => names[f.id] = f.properties.monitoring_location_name);
    const fresh = Date.now() - 3 * 864e5;
    (lc.features || []).forEach(f => { const p = f.properties; if (!p.time || new Date(p.time) < fresh) return;
      const id = p.monitoring_location_id, g = gauges[id] = gauges[id] || {id, name: names[id] || id, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1]};
      if (p.parameter_code === '00065') g.stage = +p.value; else g.flow = +p.value; g.time = p.time; });
  } catch (e) { /* USGS unavailable */ }
  await gaugesMeta;
  await Promise.all(GAUGE_ORDER.map(async lid => {
    try { const sf = await getJSON(NWPS + lid + '/stageflow');
      const ob = (sf.observed && sf.observed.data) || [], fs = (sf.forecast && sf.forecast.data) || [];
      const last = ob.filter(d => d.primary > -900).pop(), pk = fs.filter(d => d.primary > -900).reduce((m, d) => (!m || d.primary > m.primary) ? d : m, null);
      const kq = /kcfs/i.test((sf.forecast && sf.forecast.secondaryUnits) || (sf.observed && sf.observed.secondaryUnits) || 'kcfs') ? 1000 : 1;
      const pq = fs.filter(d => d.secondary > -900).reduce((m, d) => (!m || d.secondary > m.secondary) ? d : m, null);
      nws[lid] = {obs: last ? last.primary : null, obsQ: last && last.secondary > -900 ? last.secondary * kq : null, fcPeak: pk ? pk.primary : null, fcTime: pk ? pk.validTime : null, fcPeakQ: pq ? pq.secondary * kq : null};
    } catch (e) { nws[lid] = {}; }
  }));
  const byUsgs = {}; if (GM) Object.values(GM).forEach(m => byUsgs['USGS-' + m.usgs] = m);
  map.getSource('gauges').setData({type: 'FeatureCollection', features: Object.values(gauges).map(g => { const m = byUsgs[g.id];
    const c = m && g.stage != null ? catOf(g.stage, m.cats) : 'normal';
    return {type: 'Feature', geometry: {type: 'Point', coordinates: [g.lon, g.lat]}, properties: {id: g.id, nws: !!m, lid: m ? m.lid : '', color: m ? CATC[c] : '#7c8b97', label: m ? `${g.stage != null ? g.stage.toFixed(1) + ' ft' : ''}` : ''}}; })});
  renderNowGauges(); renderGaugePick(); if (curGauge && tab === 'gauges') renderGaugeDetail(); else if (tab === 'gauges') drawWs();
}
async function gaugePopup(id, lngLat) {
  const g = gauges[id]; if (!g) return;
  const m = GM && Object.values(GM).find(x => 'USGS-' + x.usgs === id);
  const pop = new maplibregl.Popup({maxWidth: '340px'}).setLngLat(lngLat).setHTML(`<div class="pp-t">${esc(g.name)}</div>${g.stage != null ? `<div class="pp-big">${g.stage.toFixed(2)} ft</div>` : ''}${g.flow != null ? `<div>${Math.round(g.flow).toLocaleString()} cfs</div>` : ''}
    ${g.time ? `<div class="pp-m">${new Date(g.time).toLocaleString([], {weekday: 'short', hour: 'numeric', minute: '2-digit'})}</div>` : ''}<div id="spark" class="pp-m">Loading the last 2 days…</div>
    ${m ? `<div class="pp-m">NWS flood stage ${m.cats.minor.stage} ft.${SINGLE ? '' : ' <a href="#" id="ppG">See flood-stage map</a>'}</div><a href="https://water.noaa.gov/gauges/${m.lid.toLowerCase()}" target="_blank" rel="noopener"><img class="hydro" src="https://water.noaa.gov/resources/hydrographs/${m.lid.toLowerCase()}_hg.png?t=${Math.floor(Date.now() / 9e5)}" alt="NWS observed and forecast hydrograph" onerror="this.remove()"></a>` : ''}
    <div class="pp-m"><a href="https://waterdata.usgs.gov/monitoring-location/${id.replace('USGS-', '')}/" target="_blank" rel="noopener">USGS gauge page</a></div>`).addTo(map);
  const pg = document.getElementById('ppG'); if (pg) pg.onclick = e => { e.preventDefault(); pop.remove(); setTab('gauges'); pickGauge(m.lid, true); };
  try {
    const pc = g.stage != null ? '00065' : '00060';
    const j = await getJSON(`${USGS}continuous/items?f=json&monitoring_location_id=${id}&parameter_code=${pc}&time=P2D&limit=1000&skipGeometry=true&properties=time,value`);
    const p = (j.features || []).map(f => [new Date(f.properties.time).getTime(), +f.properties.value]).filter(x => !isNaN(x[1])).sort((a, b) => a[0] - b[0]);
    const el = document.getElementById('spark'); if (!el) return; if (p.length < 2) { el.textContent = ''; return; }
    const W = 220, H = 52, t0 = p[0][0], t1 = p[p.length - 1][0], v0 = Math.min(...p.map(x => x[1])), v1 = Math.max(...p.map(x => x[1]));
    const d = p.map((x, i) => `${i ? 'L' : 'M'}${((x[0] - t0) / (t1 - t0 || 1) * W).toFixed(1)},${(H - 3 - (x[1] - v0) / ((v1 - v0) || 1) * (H - 8)).toFixed(1)}`).join('');
    el.innerHTML = `<svg class="spark" width="${W}" height="${H}" aria-hidden="true"><path d="${d}" fill="none" stroke="#17698f" stroke-width="2"/></svg>${pc === '00065' ? 'Stage' : 'Flow'}, last 2 days: ${v0.toFixed(2)} to ${v1.toFixed(2)}`;
  } catch (e) { const el = document.getElementById('spark'); if (el) el.textContent = ''; }
}


// ------------------------------------------------------------------ township gauges (stage loggers; a GitHub Action copies readings into data/live)
const TWP = {model: null, live: null};
const twpKeys = () => TWP.live ? Object.keys(TWP.live.gauges) : [];
const LADDER_NAME = {riv_q12k: 'bankfull', riv_2yr: '2-year', riv_5yr: '5-year', riv_10yr: '10-year', riv_25yr: '25-year', riv_50yr: '50-year', riv_100yr: '100-year', riv_500yr: '500-year'};
async function loadTownship() {
  if (!SITE.township) return;
  try { if (!TWP.model) TWP.model = await getJSON(SITE.township.model + '?v=' + SITE.v); TWP.live = await getJSON(SITE.township.live + '?t=' + Math.floor(Date.now() / 3e5)); } catch (e) { TWP.live = null; }
  if (map.getSource('twp')) map.getSource('twp').setData({type: 'FeatureCollection', features: twpKeys().map(k => { const g = TWP.live.gauges[k], s = twpStatus(k);
    return {type: 'Feature', geometry: {type: 'Point', coordinates: [g.lon, g.lat]}, properties: {k, color: !s || !s.fresh ? '#94a3b8' : s.high ? '#f08a24' : s.bank ? '#f5c400' : '#17698f', label: s ? s.stage.toFixed(1) + ' ft' : ''}}; })});
}
function twpStatus(k) {
  const g = TWP.live && TWP.live.gauges[k], m = TWP.model && TWP.model.gauges[k];
  if (!g || !g.latest) return null;
  const ageH = (Date.now() - new Date(g.latest.t)) / 36e5, stage = g.latest.stage, fresh = ageH <= 6;
  let label = '', up = null, high = false, bank = false;          // bank: over the modeled bankfull level, not yet at the 2-year level
  if (m) { const L = m.ladder, i = L.findIndex(r => r.stage > stage);
    if (i === 0) label = 'below the modeled bankfull level';
    else if (i < 0) { up = L[L.length - 1]; label = `above the modeled ${LADDER_NAME[up.id]} river level`; high = true; }
    else { up = L[i]; label = `between the modeled ${LADDER_NAME[L[i - 1].id]} and ${LADDER_NAME[up.id]} river levels`; high = i > 1; bank = i === 1; } }
  const datum = (g.datum_navd88 != null ? g.datum_navd88 : m && m.datum_navd88);
  return {g, m, ageH, stage, fresh, label, up, high, bank, elev: datum != null ? stage + datum : null};
}
function twpRow(k) {
  const s = twpStatus(k), g = TWP.live.gauges[k];
  const meta = !s ? 'no readings' : s.fresh ? (s.elev != null ? `water at ${s.elev.toFixed(1)} ft NAVD88 · ` : '') + s.label : `not reporting since ${new Date(s.g.latest.t).toLocaleDateString([], {month: 'short', day: 'numeric'})}`;
  return `<button class="grow" data-twp="${k}"><div><div class="nm">${esc(g.name.replace(/ Bridge$/, ''))}</div><div class="meta">Township gauge · ${meta}</div></div>
    <div class="rt"><div class="st">${s ? s.stage.toFixed(1) + ' ft' : '–'}</div><span class="cat ${!s || !s.fresh ? 'none' : s.high ? 'minor' : s.bank ? 'action' : ''}">${!s || !s.fresh ? 'Offline' : s.high ? 'High' : s.bank ? 'Above bankfull' : 'Normal'}</span></div></button>`;
}
function sparkSVG(series) {
  if (!series || series.length < 2) return '';
  const xs = series.map(r => r[0]), ys = series.map(r => r[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), dy = (y1 - y0) || 0.1;
  const pts = series.map(([x, y]) => `${(4 + 232 * (x - x0) / ((x1 - x0) || 1)).toFixed(1)},${(50 - 44 * (y - y0) / dy).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 240 54" width="240" height="54" aria-hidden="true"><polyline fill="none" stroke="#17698f" stroke-width="2" points="${pts}"/></svg><div class="pp-m">${y0.toFixed(2)} to ${y1.toFixed(2)} ft over the last ${Math.max(1, Math.round((x1 - x0) / 864e5))} days</div>`;
}
function twpPopup(k, lngLat) {
  const s = twpStatus(k), g = TWP.live && TWP.live.gauges[k]; if (!g) return;
  const m = s && s.m, imp = m && m.impacts ? m.impacts.slice().sort((a, b) => b.elev - a.elev) : [];
  const html = !s ? `<div class="pp-t">${esc(g.name)}</div><div class="pp-m">No readings available</div>` :
    `<div class="pp-t">${esc(g.name)}</div><div class="pp-m">Township gauge${s.fresh ? '' : ` · <span class="warn">no new reading for ${s.ageH > 48 ? Math.round(s.ageH / 24) + ' days' : Math.round(s.ageH) + ' hours'}</span>`}</div>
    <div class="pp-big">${s.stage.toFixed(2)} ft</div><div class="pp-m">${new Date(s.g.latest.t).toLocaleString([], {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'})}${s.elev != null ? ` · water surface ${s.elev.toFixed(2)} ft NAVD88` : ''}</div>
    ${s.label ? `<div>That is ${s.label} at this bridge.</div>` : ''}${sparkSVG(s.g.series)}
    ${imp.length ? `<table>${imp.map(i => `<tr><td>${esc(i.label)}</td><td>${i.elev.toFixed(1)} ft</td></tr>`).join('')}</table><div class="pp-m">Township flood elevations (NAVD88).</div>` : ''}
    <div class="pp-m"><a href="${esc(TWP.live.source)}" target="_blank" rel="noopener">Township gauge page</a></div>`;
  new maplibregl.Popup({maxWidth: '320px'}).setLngLat(lngLat || [g.lon, g.lat]).setHTML(html).addTo(map);
}
function showTwp(k) { const g = TWP.live.gauges[k]; map.flyTo({center: [g.lon, g.lat], zoom: Math.max(map.getZoom(), 14), duration: 800}); twpPopup(k); if (isPhone()) $('mapWrap').scrollIntoView({behavior: 'smooth'}); }

// ------------------------------------------------------------------ map clicks
function wire() {
  const hand = id => { map.on('mouseenter', id, () => map.getCanvas().style.cursor = 'pointer'); map.on('mouseleave', id, () => map.getCanvas().style.cursor = ''); };
  ['gauges', 'twp', 'hwm', 'roads', 'xings', 'bpts', 'bpts2', 'bfp', 'bfp3d', 'allx', 'rcams', 'tcams'].forEach(hand);
  map.on('click', async e => {
    const f = map.queryRenderedFeatures(e.point, {layers: ['rcams', 'tcams', 'twp', 'gauges', 'hwm', 'xings', 'roads', 'bpts', 'bpts2', 'bfp', 'bfp3d', 'allx', 'alerts-f'].filter(l => map.getLayer(l) && map.getLayoutProperty(l, 'visibility') !== 'none')})[0];
    if (f) {
      const p = f.properties, L = f.layer.id; let h = '';
      if (L === 'rcams' || L === 'tcams') return camPopup(L === 'rcams' ? camData.river[p.i] : camData.road[p.i]);
      if (L === 'gauges') return gaugePopup(p.id, e.lngLat);
      if (L === 'twp') return twpPopup(p.k, e.lngLat);
      if (L === 'hwm') h = hwmHTML(p);
      else if (L === 'xings') h = `<div class="pp-t">${esc(p.kind)} · ${esc(p.road || 'road')}</div><div class="pp-big">${(+p.overtop_ft).toFixed(1)} ft over the road</div><div class="pp-m">${esc(p.stream)} · peak water ${p.wse} ft, road ${p.crest} ft (NAVD88)</div>`;
      else if (L === 'roads') h = `<div class="pp-t">${esc(p.name)}</div><div class="pp-big">${(+p.max_ft).toFixed(1)} ft</div><div>${dcls(+p.max_ft)[1]} · about ${p.len_ft} ft of road under water</div><div class="pp-m">${p.evac === true || p.evac === 'true' ? 'Evacuation route · ' : ''}Owner: ${esc(p.owner || 'n/a')}</div>`;
      else if (/^b(pts|fp)/.test(L)) h = `<div class="pp-t">Building</div><div class="pp-big">${(+p.max_ft).toFixed(1)} ft</div><div>of modeled water alongside (not inside depth)</div><div class="pp-m">${scen ? esc(scen.meta.name) : ''}</div>`;
      else if (L === 'allx') h = `<div class="pp-t">${esc(p.kind)} ${esc(p.cid)}</div>${esc(p.road || 'Road')} over ${esc(p.stream || 'stream')}<div class="pp-m">Drainage area ${Math.round(p.da_ac || 0).toLocaleString()} ac · ${esc(p.src)}</div>`;
      else if (L === 'alerts-f') h = `<div class="pp-t">${esc(p.event)}</div><div class="pp-m">${esc(p.headline || '')}</div>`;
      new maplibregl.Popup({maxWidth: '320px'}).setLngLat(e.lngLat).setHTML(h).addTo(map); return;
    }
    if (tab === 'gauges' && !curGauge && WS && wsVals) {
      const b = WS.bounds, P = maplibregl.MercatorCoordinate, sw = P.fromLngLat([b[0][1], b[0][0]]), ne = P.fromLngLat([b[1][1], b[1][0]]), q = P.fromLngLat([e.lngLat.lng, e.lngLat.lat]);
      const fx = (q.x - sw.x) / (ne.x - sw.x), fy = (q.y - ne.y) / (sw.y - ne.y); if (fx < 0 || fx >= 1 || fy < 0 || fy >= 1) return;
      const i = (Math.floor(fy * wsVals.h) * wsVals.w + Math.floor(fx * wsVals.w)) * 4, L = wsVals.d[i], z = wsVals.d[i + 1]; if (!L || z > 4) return;
      const lid = WS.gauges[z], m = GM[lid], lv = ['', 'Action', 'Minor', 'Moderate', 'Major', 'the record crest'][L], st = WS.levels[z][L - 1];
      new maplibregl.Popup().setLngLat(e.lngLat).setHTML(`<div class="pp-t">Floods at ${lv}</div><div>when the ${esc(m.name.replace(/^.* (at|below|near) /, ''))} gauge reaches about ${st.toFixed(1)} ft</div><div class="pp-m">Screening estimate from the flood models, assuming an even storm. <a href="#" id="ppGg">Open this gauge</a></div>`).addTo(map);
      const a2 = document.getElementById('ppGg'); if (a2) a2.onclick = ev => { ev.preventDefault(); document.querySelectorAll('.maplibregl-popup').forEach(p => p.remove()); pickGauge(lid, true); };
      return;
    }
    if (tab === 'gauges' && curGauge) {
      const v = gVals[curGauge], m = GM[curGauge]; if (!v) return;
      const b = m.bounds, P = maplibregl.MercatorCoordinate, sw = P.fromLngLat([b[0][1], b[0][0]]), ne = P.fromLngLat([b[1][1], b[1][0]]), q = P.fromLngLat([e.lngLat.lng, e.lngLat.lat]);
      const fx = (q.x - sw.x) / (ne.x - sw.x), fy = (q.y - ne.y) / (sw.y - ne.y); if (fx < 0 || fx >= 1 || fy < 0 || fy >= 1) return;
      const t = v.d[(Math.floor(fy * v.h) * v.w + Math.floor(fx * v.w)) * 4]; if (t === 255) return;
      const st = t / 10 + (m.offset || 0), c = catOf(st, m.cats);
      new maplibregl.Popup().setLngLat(e.lngLat).setHTML(`<div class="pp-t">Gets wet at about ${st.toFixed(1)} ft</div><div>on the ${esc(m.name.split(' at ')[1] || m.name.split(' below ')[1] || '')} gauge${c !== 'normal' ? ` (${CATNAME[c]} stage)` : ''}</div><div class="pp-m">Screening estimate from the model and 10-ft lidar.</div>`).addTo(map);
      return;
    }
    if (state.flood && scen) {
      const d = await depthAt(e.lngLat.lng, e.lngLat.lat); if (d == null) return;
      const txt = d < .25 ? 'Little or no standing water expected here.' : d < .5 ? 'Shallow water. Passable with care.' : d < 1 ? 'Hazardous: can stall cars and knock a person over.' : 'Dangerous: do not enter. Can float vehicles.';
      new maplibregl.Popup().setLngLat(e.lngLat).setHTML(`<div class="pp-m">${esc(scen.meta.name)}</div><div class="pp-big">${d.toFixed(1)} ft</div><div>${txt}</div>`).addTo(map);
    }
  });
}

// ------------------------------------------------------------------ check an address
// Geocode (Esri World Geocoder), then read the flood-level map, the shown storm and the flooded roads around that spot.
const GEOCODE = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates';
let addrMarker = null;
function pixAt(v, b, lng, lat) {
  const P = maplibregl.MercatorCoordinate, sw = P.fromLngLat([b[0][1], b[0][0]]), ne = P.fromLngLat([b[1][1], b[1][0]]), q = P.fromLngLat([lng, lat]);
  const fx = (q.x - sw.x) / (ne.x - sw.x), fy = (q.y - ne.y) / (sw.y - ne.y); if (fx < 0 || fx >= 1 || fy < 0 || fy >= 1) return null;
  return {x: Math.floor(fx * v.w), y: Math.floor(fy * v.h), r: m => Math.max(1, Math.ceil(m * q.meterInMercatorCoordinateUnits() / ((ne.x - sw.x) / v.w)))};
}
const metersTo = (a, b) => { const k = Math.cos(a[1] * Math.PI / 180); return Math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * 111320; };
async function checkAddress(q) {
  const out = $('addrOut'); out.innerHTML = '<p class="fine">Looking up the address…</p>';
  const [[x0, y0], [x1, y1]] = SITE.fit, body = new URLSearchParams({f: 'json', SingleLine: q, maxLocations: '1', outFields: 'Match_addr', searchExtent: `${x0 - .05},${y0 - .05},${x1 + .05},${y1 + .05}`, location: `${(x0 + x1) / 2},${(y0 + y1) / 2}`});
  let c = null; try { const j = await (await fetch(GEOCODE, {method: 'POST', body})).json(); c = (j.candidates || [])[0]; } catch (e) {}
  if (!c || c.score < 75) { out.innerHTML = '<p class="fine">Could not find that address. Try a street number, street and town.</p>'; return; }
  const ll = [c.location.x, c.location.y], name = c.address.replace(/, (Pennsylvania|PA)(, \d{5})?(, USA)?$/, '');
  if (ll[0] < x0 - .02 || ll[0] > x1 + .02 || ll[1] < y0 - .02 || ll[1] > y1 + .02) { out.innerHTML = `<p class="fine">${esc(name)} is outside the area this dashboard covers.</p>`; return; }
  if (addrMarker) addrMarker.remove(); addrMarker = new maplibregl.Marker({color: '#13263a'}).setLngLat(ll).addTo(map);
  map.easeTo({center: ll, zoom: Math.max(map.getZoom(), 15), offset: [0, Math.min(120, map.getContainer().clientHeight * 0.15)]});
  const rows = [];
  // 1. NWS flood levels (whole-area map): level at this spot, and the lowest level within about 300 ft
  await Promise.all([wsMeta, gaugesMeta]);
  if (WS) {
    if (!wsVals) wsVals = await decodePNG(GBASE + WS.img + '?v=' + SITE.v);
    const p = pixAt(wsVals, WS.bounds, ll[0], ll[1]);
    if (p) {
      const at = (x, y) => { if (x < 0 || y < 0 || x >= wsVals.w || y >= wsVals.h) return null; const i = (y * wsVals.w + x) * 4; return wsVals.d[i] && wsVals.d[i + 1] <= 4 ? [wsVals.d[i], wsVals.d[i + 1]] : null; };
      let here = at(p.x, p.y), near = null; const R = p.r(90);
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { if (dx * dx + dy * dy > R * R) continue; const v = at(p.x + dx, p.y + dy); if (v && (!near || v[0] < near[0])) near = v; }
      const lvTxt = ([L, z]) => { const lid = WS.gauges[z], m = GM && GM[lid], st = WS.levels[z][L - 1], cur = liveStage(lid), fc = nws[lid] && nws[lid].fcPeak;
        const gname = m ? m.name.replace(/West Branch Brandywine Creek|East Branch Brandywine Creek|Brandywine Creek/, x => x.includes('West') ? 'West Branch' : x.includes('East') ? 'East Branch' : 'Brandywine').replace(/Honeybrook/, 'Honey Brook') : lid;
        return `${L === 5 ? 'the <b>record crest</b>' : `<b>${['', 'Action', 'Minor', 'Moderate', 'Major'][L]}</b> stage`} on the ${esc(gname)} gauge, about <b>${st.toFixed(1)} ft</b>.${cur != null ? ` It reads ${cur.toFixed(1)} ft now${fc != null ? `, forecast crest ${fc.toFixed(1)} ft` : ''}.` : ''}`; };
      rows.push(here ? `<div class="ar"><span class="ak">River flooding</span><span>This spot first gets wet at ${lvTxt(here)}</span></div>`
        : near ? `<div class="ar"><span class="ak">River flooding</span><span>This spot stays dry at every NWS level, but water within about 300 ft first arrives at ${lvTxt(near)}</span></div>`
        : `<div class="ar"><span class="ak">River flooding</span><span>Dry at every NWS flood level, up to the record crest.</span></div>`);
    }
  }
  // 2. the storm shown on the map
  if (scen && vals) {
    const nm = [selR, selL].map(id => CAT.find(x => x.id === id)).filter(Boolean).map(x => x.short || x.name).join(' + ');
    const d = await depthAt(ll[0], ll[1]); let mx = 0; const p = pixAt(vals, scen.bounds, ll[0], ll[1]);
    if (p) { const R = p.r(90); for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const x = p.x + dx, y = p.y + dy; if (x < 0 || y < 0 || x >= vals.w || y >= vals.h || dx * dx + dy * dy > R * R) continue; const v = vals.d[(y * vals.w + x) * 4]; if (v < 250) mx = Math.max(mx, v * scen.value_scale); } }
    if (d != null) rows.push(`<div class="ar"><span class="ak">${esc(nm)}</span><span>${d >= .25 ? `About <b>${d.toFixed(1)} ft</b> of water here.` : 'No standing water here.'}${mx >= .5 && mx > d + .2 ? ` Up to ${mx.toFixed(1)} ft within about 300 ft.` : ''}</span></div>`);
    else rows.push(`<div class="ar"><span class="ak">${esc(nm)}</span><span>Outside the modeled area for this storm.</span></div>`);
    const roads = {}; (scen.roads.features || []).filter(f => roadOK(f.properties)).forEach(f => { const g = f.geometry, cs = g.type === 'LineString' ? g.coordinates : [].concat(...g.coordinates);
      const dm = Math.min(...cs.map(pt => metersTo(pt, ll))); if (dm < 800 && (!roads[f.properties.name] || roads[f.properties.name].d > dm)) roads[f.properties.name] = {d: dm, ft: f.properties.max_ft}; });
    const rl = Object.entries(roads).sort((a, b) => a[1].d - b[1].d).slice(0, 4);
    rows.push(`<div class="ar"><span class="ak">Roads within ½ mile</span><span>${rl.length ? rl.map(([n, r]) => `${esc(n)} (${r.ft.toFixed(1)} ft)`).join(', ') : `None flooded in this storm.`}</span></div>`);
  }
  out.innerHTML = `<div class="acard"><div class="at">${esc(name)}</div>${rows.join('') || '<p class="fine">No flood data here.</p>'}<p class="fine">Screening estimates from the flood models. Ground-floor and basement flooding depend on details the model does not have.</p><button class="linkbtn" id="addrClear">Clear</button></div>`;
  $('addrClear').onclick = () => { out.innerHTML = ''; $('addrIn').value = ''; if (addrMarker) { addrMarker.remove(); addrMarker = null; } };
}
(function addrUI() {
  const box = document.createElement('div'); box.className = 'addr';
  box.innerHTML = `<h2 class="h"${SIMPLE ? ' hidden' : ''}>Check an address</h2><form id="addrForm" role="search"><input id="addrIn" type="search" placeholder="${SIMPLE ? 'Check an address' : 'Street address or place'}" autocomplete="street-address" enterkeyhint="search" aria-label="Address to check"><button class="btn">Check</button></form><div id="addrOut" aria-live="polite"></div>`;
  $('statusCard').after(box);
  $('addrForm').onsubmit = e => { e.preventDefault(); const v = $('addrIn').value.trim(); if (v) checkAddress(v); };
  const b = document.createElement('div'); b.id = 'mapBanner'; b.className = 'mbanner'; b.hidden = true; $('map').appendChild(b);
})();

// ------------------------------------------------------------------ cameras
// River cameras: USGS HIVIS cameras at streamgages (public images, no key). Road cameras: Windy webcams through
// a small relay that keeps the API key server-side (SITE.cams.relay). Windy's terms: show their image URLs as
// given, unstretched, and link each image to its Windy page. Their free-tier links expire, so they refresh with the page.
const NIMS = 'https://usgs-nims-images.s3.amazonaws.com/';
const camData = {river: [], road: []};
const agoTxt = iso => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
function loadRiverCams() {
  if (!SITE.cams) return; const ts = Math.floor(Date.now() / 3e5);
  camData.river = (SITE.cams.usgs || []).map(c => ({...c, kind: 'river', thumb: `${NIMS}thumbnail/${c.id}/${c.id}_newest.jpg?ts=${ts}`, image: `${NIMS}overlay/${c.id}/${c.id}_newest.jpg?ts=${ts}`, link: `https://apps.usgs.gov/hivis/camera/${c.id}`, credit: 'USGS'}));
  map.getSource('camsR').setData({type: 'FeatureCollection', features: camData.river.map((c, i) => ({type: 'Feature', geometry: {type: 'Point', coordinates: [c.lon, c.lat]}, properties: {i}}))});
  renderCams();
}
let roadAt = 0;
async function loadRoadCams() {
  const C = SITE.cams; if (!C || !C.relay || Date.now() - roadAt < 4 * 60e3) return; roadAt = Date.now();
  try {
    const j = await (await fetch(`${C.relay}?lat=${C.lat}&lon=${C.lon}&radius=${C.radius}&limit=50`)).json();
    camData.road = (j.webcams || []).map(w => ({id: w.id, name: w.title, lat: w.lat, lon: w.lon, kind: 'road', thumb: w.thumb, image: w.image, width: w.width, height: w.height, link: w.link, updated: w.updated, credit: 'Windy webcams'}));
  } catch (e) { camData.road = []; roadAt = 0; }
  renderRoadCams();
  const src = map.getSource('camsT'); if (!src) roadAt = 0;   // map still loading: the first refresh fetches again and adds the dots
  else src.setData({type: 'FeatureCollection', features: camData.road.map((c, i) => ({type: 'Feature', geometry: {type: 'Point', coordinates: [c.lon, c.lat]}, properties: {i}}))});
  roadCamLabel();
}
function roadCamLabel() { const b = $('roadCamBtn'), n = camData.road.length; if (b) b.textContent = state.tcams ? `Hide road cameras${n ? ` (${n})` : ''}` : 'Show road cameras on the map'; }
function camPopup(c) {
  if (!c) return; document.querySelectorAll('.maplibregl-popup').forEach(p => p.remove());
  new maplibregl.Popup({maxWidth: '360px', className: 'campop'}).setLngLat([c.lon, c.lat]).setHTML(
    `<div class="pp-t">${esc(c.name)}</div><a href="${c.link}" target="_blank" rel="noopener"><img class="camimg" src="${c.image}" alt="Latest camera image: ${esc(c.name)}"${c.width ? ` width="${c.width}" height="${c.height}"` : ''}></a>
     <div class="pp-m">${c.updated ? agoTxt(c.updated) + ' · ' : ''}<a href="${c.link}" target="_blank" rel="noopener">${c.kind === 'road' ? 'View on Windy' : 'Open in USGS HIVIS'}</a> · ${c.credit}</div>`).addTo(map);
}
function showCam(c, layer) {
  if (!state[layer]) toggle(layer, true);
  map.easeTo({center: [c.lon, c.lat], zoom: Math.max(map.getZoom(), 13), offset: [0, Math.min(200, map.getContainer().clientHeight * .28)]}); camPopup(c); if (isPhone()) scrollTo({top: 0, behavior: 'smooth'});
}
// Windy names most cameras after the township only, so the list is grouped by town, nearest town first
function renderRoadCams() {
  const box = $('roadCamList'); if (!box) return; const n = camData.road.length;
  $('roadCamCount').textContent = n ? `(${n})` : '';
  if (!n) { box.innerHTML = `<p class="hint">${roadAt ? 'No road cameras found nearby.' : 'Road cameras did not load. Close and reopen this list to try again.'}</p>`; return; }
  const C = SITE.cams, dist = c => Math.hypot(c.lat - C.lat, (c.lon - C.lon) * Math.cos(C.lat * Math.PI / 180)), towns = new Map();
  camData.road.map((c, i) => ({c, i})).sort((a, b) => dist(a.c) - dist(b.c)).forEach(o => {
    const m = String(o.c.name || '').match(/^([^:›]*)(?:[:›]\s*(.*))?$/) || [], town = (m[1] || '').trim() || 'Other';
    if (!towns.has(town)) towns.set(town, []); towns.get(town).push({...o, at: m[2] || ''});
  });
  box.innerHTML = [...towns].map(([t, a]) => `<h3>${esc(t)}</h3><div class="rcgrid">${a.map(({c, i, at}) => `<div class="rcam"><button data-i="${i}" aria-label="Show on the map: ${esc(c.name)}"><img src="${esc(c.thumb)}" alt="" loading="lazy" width="200" height="112" onerror="this.closest('.rcam').classList.add('noimg')"></button>${at ? `<b>${esc(at)}</b>` : ''}<span>${c.updated ? agoTxt(c.updated) + ' · ' : ''}<a href="${esc(c.link)}" target="_blank" rel="noopener">Windy</a></span></div>`).join('')}</div>`).join('');
  box.querySelectorAll('button').forEach(b => b.onclick = () => showCam(camData.road[+b.dataset.i], 'tcams'));
}
function renderCams() {
  const box = $('camStrip'); if (!box) return;
  box.innerHTML = camData.river.map((c, i) => `<button class="cam" data-i="${i}"><img src="${c.thumb}" alt="" loading="lazy" width="160" height="90" onerror="this.closest('.cam').hidden=true"><span>${esc(c.short || c.name)}</span></button>`).join('');
  box.querySelectorAll('.cam').forEach(b => b.onclick = () => showCam(camData.river[+b.dataset.i], 'rcams'));
}
(function camUI() {
  if (!SITE.cams) return;
  const sec = document.createElement('section'); sec.className = 'pane camsbox';
  sec.innerHTML = `<h2 class="h">River cameras${SIMPLE ? '' : ' <span class="hint">USGS, new image about every 15 min</span>'}</h2><div class="camstrip" id="camStrip"></div>${SITE.cams.relay ? '<button class="linkbtn" id="roadCamBtn">Show road cameras on the map</button><details class="roadcams" id="roadCams"><summary>Road camera images <span id="roadCamCount"></span></summary><div class="rclist" id="roadCamList"><p class="hint">Loading…</p></div></details>' : ''}`;
  if (SIMPLE) $('pane-flood').after(sec); else { const ng = $('nowGauges'); ng.after(sec); sec.classList.remove('pane'); }
  const rb = $('roadCamBtn'); if (rb) rb.onclick = () => { toggle('tcams', !state.tcams); };
  const rd = $('roadCams'); if (rd) rd.ontoggle = () => { if (rd.open) loadRoadCams(); };
})();

// ------------------------------------------------------------------ exports
function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], {type})); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
$('btnSar').onclick = () => {
  if (!scen) return; const tag = scen.meta.name;
  const feats = [].concat(scen.extent.features.map(f => ({type: 'Feature', geometry: f.geometry, properties: {title: `Flooding ${f.properties.depth_class}`, description: tag, class: 'Shape', fill: f.properties.depth_class === '3+ ft' ? '#08308C' : '#3182CE', 'fill-opacity': .35, stroke: '#08308C', 'stroke-width': 1}})),
    scen.roads.features.filter(f => roadOK(f.properties)).map(f => ({type: 'Feature', geometry: f.geometry, properties: {title: `${f.properties.name}: ${f.properties.max_ft.toFixed(1)} ft`, description: `${tag}. About ${f.properties.len_ft} ft of road under water.`, class: 'Shape', stroke: f.properties.max_ft >= 2 ? '#E0352B' : '#F08A24', 'stroke-width': 5}})),
    scen.crossings.features.filter(f => xingOK(f.properties)).map(f => ({type: 'Feature', geometry: f.geometry, properties: {title: `${f.properties.road || 'Road'} crossing: ${f.properties.overtop_ft.toFixed(1)} ft over`, description: `${f.properties.kind} ${f.properties.id} over ${f.properties.stream}. ${tag}`, class: 'Marker', 'marker-color': f.properties.overtop_ft > 1 ? 'E0352B' : 'F08A24', 'marker-symbol': 'danger'}})));
  download(`${SITE.slug || 'Brandywine'}_${scen.meta.id.replace('+', '_with_')}_SARTopo.geojson`, JSON.stringify({type: 'FeatureCollection', features: feats}), 'application/geo+json');
};
$('btnCsv').onclick = () => {
  if (!scen) return; const rows = [['road', 'max_depth_ft', 'approx_length_ft', 'evac_route', 'main_road', 'owner', 'lat', 'lon', 'storm']];
  scen.roads.features.filter(f => roadOK(f.properties)).sort((a, b) => b.properties.max_ft - a.properties.max_ft).forEach(f => { const p = f.properties, c = f.geometry.coordinates[Math.floor(f.geometry.coordinates.length / 2)];
    rows.push([p.name, p.max_ft, p.len_ft, p.evac ? 'yes' : '', p.major ? 'yes' : '', p.owner || '', c[1], c[0], scen.meta.name]); });
  download(`${SITE.slug || 'Brandywine'}_${scen.meta.id.replace('+', '_with_')}_road_closures.csv`, rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');
};

// ------------------------------------------------------------------ tooltips
const tip = $('tip');
document.addEventListener('mouseover', e => { const t = e.target.closest('[data-tip]'); if (!t) return; tip.textContent = t.dataset.tip; tip.style.display = 'block'; const r = t.getBoundingClientRect(); tip.style.left = Math.min(r.left, innerWidth - 310) + 'px'; tip.style.top = (r.bottom + 6) + 'px'; });
document.addEventListener('mouseout', e => { if (e.target.closest('[data-tip]')) tip.style.display = 'none'; });
document.addEventListener('click', e => { const t = e.target.closest('[data-tip]'); if (t) { tip.textContent = t.dataset.tip; tip.style.display = tip.style.display === 'block' ? 'none' : 'block'; const r = t.getBoundingClientRect(); tip.style.left = Math.max(8, Math.min(r.left, innerWidth - 310)) + 'px'; tip.style.top = (r.bottom + 6) + 'px'; } });

// ------------------------------------------------------------------ refresh cycle
async function refreshAll() {
  $('btnRefresh').classList.add('spin'); $('updated').textContent = 'Updating…';
  RADAR.forEach((f, i) => { const s = map.getSource('radar' + i); if (s) s.setTiles([IEM + f + '/{z}/{x}/{y}.png?_=' + Date.now()]); });
  await Promise.all([loadPastRain(), loadQpf(), loadAlerts(), loadGauges(), loadTownship()]); loadRiverCams();
  if ($('rainSum')) { const v = id => ($(id).querySelector('.v') || {}).textContent || '–'; $('rainSum').textContent = `${v('past1')} last day · ${v('qpf24')} next day`; } if (state.tcams || ($('roadCams') && $('roadCams').open)) loadRoadCams();
  renderNowGauges(); renderGaugePick();
  computeStatus();
  if ($('autoMatch').checked || !scen) await applyAuto();
  $('btnRefresh').classList.remove('spin');
  $('updated').textContent = 'Updated ' + new Date().toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
}
$('btnRefresh').onclick = refreshAll;

map.on('load', () => {
  addLayers(); setBase('Imagery'); buildPanel(); wire(); setView('critical'); renderStorms();
  map.fitBounds(SITE.fit, {padding: isPhone() ? 10 : 40, duration: 0});
  document.querySelectorAll('.maplibregl-ctrl-attrib').forEach(a => a.classList.remove('maplibregl-compact-show'));
  refreshAll();
  if (SIMPLE) { setMode('storm'); booted = true; }
  setInterval(refreshAll, 5 * 60 * 1000);
});
})();
