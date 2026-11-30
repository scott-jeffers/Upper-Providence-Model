"""(v2: lidar detail) NWS flood-stage maps for Upper Providence River Flood Watch (same output format as Brandywine Flood Watch).

The river runs are a ladder of steady river floods (bankfull, 2- to 500-year) with set flows on the Schuylkill (qS)
and Perkiomen (qP). Each flooded pixel is tied to the NWS gauge that measures its river:
  Perkiomen Creek -> Graterford (GRAP1, flow qP)
  Schuylkill above the Perkiomen -> Pottstown (PTNP1, flow qS / 1.02)
  Schuylkill below the Perkiomen -> Norristown (NRSP1, flow qS + qP)
v2: depth comes from the z16 (~1.8 m) grids that dtiles.py builds for the storm maps (smooth water surface minus
the 1-m terrain); 0.25 ft counts as wet. The township flood-level map is served as tiles; the one-gauge slider
images are kept at half that detail (~3.6 m) so they redraw quickly on phones.
For each pixel we find the flow at which it first has 0.25 ft of water (interpolating depth between the two
bracketing runs), then convert that flow to a stage at its gauge with the NWS rating. Output:
  data/gauges/<lid>.png   8-bit: (stage - offset) * 10, 255 = dry / other gauge
  data/gauges/gauges.json per-gauge NWS categories, crests, impacts, ladder stages, bounds
  data/gauges/watershed.png/json  R = first NWS level (1 action .. 5 record), G = gauge index
usage: python3 tools/flood_stage_maps_up.py  (needs network for NOAA NWPS)"""
import json, os, io, base64, re, subprocess, numpy as np
from PIL import Image
from pyproj import Transformer
from scipy.spatial import cKDTree

D = os.path.join(os.path.dirname(__file__), '..', 'Dashboard'); OUT = f'{D}/data/gauges'; os.makedirs(OUT, exist_ok=True)
def jsobj(path, key):
    t = open(path).read(); i = t.index('=', t.index(key)) + 1; return json.loads(t[i:].strip().rstrip(';'))
CAT = jsobj(f'{D}/data/scenarios/index.js', 'SCENARIO_INDEX')
ML = jsobj(f'{D}/data/model_layers.js', 'MODEL_LAYERS')
LADDER = sorted([c for c in CAT if c['kind'] == 'river' and c.get('available') and (c.get('rp') or c['id'] == 'riv_q12k')], key=lambda c: c['qS'])
GAUGES = {'GRAP1': dict(flow=lambda c: c['qP'], river='Perkiomen Creek'),
          'PTNP1': dict(flow=lambda c: c['qS'] / 1.02, river='Schuylkill River'),
          'NRSP1': dict(flow=lambda c: c['qS'] + c['qP'], river='Schuylkill River')}
GORDER = ['PTNP1', 'GRAP1', 'NRSP1']   # NRSP1 metadata only: the model ends at the Perkiomen confluence
curl = lambda u: json.loads(subprocess.run(['curl', '-s', '-m', '40', u], capture_output=True, text=True).stdout)

# ---- NWS gauge metadata and ratings
meta = {}
for lid in GORDER:
    g = curl(f'https://api.water.noaa.gov/nwps/v1/gauges/{lid}'); r = curl(f'https://api.water.noaa.gov/nwps/v1/gauges/{lid}/ratings')
    rs = np.array([d['stage'] for d in r['data']]); rq = np.array([d['flow'] for d in r['data']])
    c = g['flood']['categories']
    meta[lid] = dict(lid=lid, usgs=g['usgsId'], name=g['name'], lat=g['latitude'], lon=g['longitude'],
        cats={k: {'stage': c[k]['stage'], 'flow': int(round(float(np.interp(c[k]['stage'], rs, rq)), -1))} for k in ('action', 'minor', 'moderate', 'major')},
        crests=[dict(date=x['occurredTime'][:10], stage=x['stage'], flow=x.get('flow')) for x in sorted(g['flood']['crests']['historic'], key=lambda x: -x['stage'])[:6]],
        impacts=[dict(stage=x['stage'], text=x['statement']) for x in g['flood'].get('impacts', [])], rating=(rs, rq))
    print(lid, g['name'], {k: v['stage'] for k, v in meta[lid]['cats'].items()}, 'rating to', rs.max(), rq.max(), 'record', meta[lid]['crests'][0])
def stage_of(lid, q):
    rs, rq = meta[lid]['rating']; q = np.asarray(q, float)
    out = np.interp(q, rq, rs)
    hi = q > rq.max()                      # extrapolate above the rating with its top slope (log-log)
    if hi.any():
        k = max(1, len(rq) // 20); b = np.log(rs[-1] - rs[0] + 1e-6 + 0) if False else None
        s1, s0, q1, q0 = rs[-1], rs[-k - 1], rq[-1], rq[-k - 1]
        out[hi] = s1 + (s1 - s0) * np.log(q[hi] / q1) / np.log(q1 / q0)
    return out

# ---- ladder depth grids: the storm-map grids (uint16, 0.01 ft) - all share one z16 grid
import rasterio
dep = []
for c in LADDER:
    with rasterio.open(f'/home/claude/dash/d2/UP_{c["id"]}.tif') as r: dep.append(r.read(1)); TR = r.transform
dep = np.array(dep); K, H, W = dep.shape
print('ladder', [c['id'] for c in LADDER], dep.shape)
x0, y1 = TR.c, TR.f; x1, y0 = x0 + W * TR.a, y1 + H * TR.e
_inv = Transformer.from_crs(3857, 4326, always_xy=True); _w, _s = _inv.transform(x0, y0); _e, _n = _inv.transform(x1, y1)
bounds = [[round(_s, 6), round(_w, 6)], [round(_n, 6), round(_e, 6)]]
tm = Transformer.from_crs(4326, 3857, always_xy=True)
wet = dep >= 25
first = np.where(wet.any(0), wet.argmax(0), -1); del wet
rr, cc = np.nonzero(first >= 0); xs = x0 + (cc + .5) * (x1 - x0) / W; ys = y1 - (rr + .5) * (y1 - y0) / H

# ---- which gauge governs each wet pixel: nearest of Perkiomen / Schuylkill, Schuylkill split at the confluence
lines = {}
for f in ML['streams']['features']:
    n = f['properties'].get('NAME') or f['properties'].get('name')
    if n in ('Perkiomen Creek', 'Schuylkill River'):
        g = f['geometry']; parts = [g['coordinates']] if g['type'] == 'LineString' else g['coordinates']
        for p in parts: lines.setdefault(n, []).extend(p)
pts = {n: np.array([tm.transform(*p[:2]) for p in v]) for n, v in lines.items()}
perk, sch = pts['Perkiomen Creek'], pts['Schuylkill River']
conf = perk[np.argmin(cKDTree(sch).query(perk)[0])]           # Perkiomen point closest to the Schuylkill
# downstream direction on the Schuylkill: toward Norristown
nrs = np.array(tm.transform(meta['NRSP1']['lon'], meta['NRSP1']['lat'])); pts_ = np.array(tm.transform(meta['PTNP1']['lon'], meta['PTNP1']['lat']))
axis = (nrs - pts_) / np.linalg.norm(nrs - pts_)
dP, _ = cKDTree(perk).query(np.c_[xs, ys]); dS, iS = cKDTree(sch).query(np.c_[xs, ys])
onS = dS < dP
below = ((sch[iS] - conf) @ axis) > 0
zone = np.where(~onS, 1, 0).astype('uint8')      # index into GORDER (Schuylkill -> Pottstown, Perkiomen -> Graterford)

# ---- flow and stage at which each pixel first floods
thr_stage = np.full(len(rr), np.nan)
for zi, lid in enumerate(GORDER[:2]):
    sel = zone == zi; q = np.array([GAUGES[lid]['flow'](c) for c in LADDER])
    k = first[rr[sel], cc[sel]]; dk = dep[k, rr[sel], cc[sel]] / 100.0; dp = np.where(k > 0, dep[np.maximum(k - 1, 0), rr[sel], cc[sel]] / 100.0, 0)
    f = np.clip((0.25 - dp) / np.maximum(dk - dp, 1e-3), 0, 1)
    qk = q[k]; qp = np.where(k > 0, q[np.maximum(k - 1, 0)], q[0] * 0.5)
    qstar = qp + f * (qk - qp)
    thr_stage[sel] = stage_of(lid, qstar)
    meta[lid]['run_stage'] = {c['id']: round(float(stage_of(lid, [GAUGES[lid]['flow'](c)])[0]), 1) for c in LADDER}
    print(lid, 'pixels', int(sel.sum()), 'run stages', meta[lid]['run_stage'])

# ---- per-gauge images + gauges.json, and the watershed image
gj = {}; R_ = np.zeros((H, W), 'uint8'); G_ = np.full((H, W), 255, 'uint8')
for zi, lid in enumerate(GORDER[:2]):
    m = meta[lid]; sel = zone == zi
    lo = m['cats']['action']['stage'] - 3; rec = m['crests'][0]['stage'] if m['crests'] else m['cats']['major']['stage'] + 3
    hi = max(rec, m['cats']['major']['stage']) + 3; off = float(np.floor(lo))
    v = np.full((H, W), 255, 'uint8'); st = thr_stage[sel]
    v[rr[sel], cc[sel]] = np.clip(np.round((np.maximum(st, lo) - off) * 10), 0, 254).astype('uint8')
    v[rr[sel][st > hi], cc[sel][st > hi]] = 255
    v = v[:H // 2 * 2, :W // 2 * 2].reshape(H // 2, 2, W // 2, 2).min(axis=(1, 3))     # half detail: lowest stage in each 2x2
    Hh, Wh = v.shape
    ys_, xs_ = np.nonzero(v != 255)
    r0, r1, c0, c1 = ys_.min(), ys_.max() + 1, xs_.min(), xs_.max() + 1
    Image.fromarray(v[r0:r1, c0:c1], 'L').save(f'{OUT}/{lid}.png', optimize=True)
    inv = Transformer.from_crs(3857, 4326, always_xy=True)
    sx, sy = 2 * TR.a, -2 * TR.e
    bw, bs = inv.transform(x0 + c0 * sx, y1 - r1 * sy); be, bn = inv.transform(x0 + c1 * sx, y1 - r0 * sy)
    line = sch if lid != 'GRAP1' else perk
    if lid != 'GRAP1':
        side = ((line - conf) @ axis) > 0; line = line[side] if lid == 'NRSP1' else line[~side]
    rl = [inv.transform(*p) for p in line[::max(1, len(line) // 200)]]
    rs = list(m['run_stage'].values())
    gj[lid] = dict(lid=lid, usgs=m['usgs'], name=m['name'], lat=m['lat'], lon=m['lon'], river=GAUGES[lid]['river'], cats=m['cats'], crests=m['crests'], impacts=m['impacts'],
        bounds=[[round(bs, 6), round(bw, 6)], [round(bn, 6), round(be, 6)]], img=f'data/gauges/{lid}.png', offset=off,
        stage_min=float(lo), stage_max=float(hi), run_stage=m['run_stage'], model_range=[min(rs), max(rs)], reach=[],  # unordered cell points draw as zigzags; the river channel colour already shows the reach

        rating=[[round(float(a), 2) for a in m['rating'][0][::5]], [round(float(a)) for a in m['rating'][1][::5]]])
    # watershed: first NWS level
    levels = [m['cats'][k]['stage'] for k in ('action', 'minor', 'moderate', 'major')] + [max(rec, m['cats']['major']['stage'] + 1)]
    L = np.zeros(len(st), 'uint8')
    for li in range(4, -1, -1): L[st <= levels[li]] = li + 1
    R_[rr[sel], cc[sel]] = L; G_[rr[sel], cc[sel]] = np.where(L > 0, zi, 255)
    gj[lid]['levels'] = levels
    print(lid, 'img', (r1 - r0, c1 - c0), 'levels', levels)
json.dump(gj, open(f'{OUT}/gauges.json', 'w'), separators=(',', ':'))
os.makedirs('/home/claude/dash/ws2up', exist_ok=True)
prof = dict(driver='GTiff', height=H, width=W, count=2, dtype='uint8', crs='EPSG:3857', transform=TR, nodata=0, compress='deflate', tiled=True, blockxsize=256, blockysize=256)
with rasterio.open('/home/claude/dash/ws2up/UP.tif', 'w', **prof) as o: o.write(R_, 1); o.write(np.where(R_ > 0, G_, 0).astype('uint8'), 2)
json.dump({'bounds': bounds, 'gauges': GORDER[:2], 'levels': [gj[l]['levels'] for l in GORDER[:2]], 'img': 'data/gauges/watershed.png'}, open(f'{OUT}/watershed.json', 'w'), separators=(',', ':'))
import sys; sys.path.insert(0, '/home/claude/dash'); import wstiles
wstiles.tiles(f'{OUT}/wstiles', OUT, ['/home/claude/dash/ws2up/UP.tif'])
print('done')
