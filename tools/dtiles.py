"""Storm-map tiles for the Valley Creek and Upper Providence dashboards, same method as depth2.py.

Peak water surface interpolated smoothly between cell centres, sampled on the z16 web-map grid (~1.8 m), minus
ground (Valley Creek: 1-m USGS lidar; Upper Providence: the model's own 1-m terrain, averaged to 2 m). 0.25 ft+
is wet; specks under 1/4 acre removed. Pixels farther than 100 ft from any model cell centre are outside the model.
usage: python3 dtiles.py VC|UP <cells.npz> <scenario id> <out tiles dir>
"""
import sys, os, math, json, subprocess, numpy as np, rasterio
from rasterio.transform import Affine
from rasterio.warp import reproject, Resampling
from scipy.interpolate import LinearNDInterpolator
from scipy.spatial import cKDTree
from scipy import ndimage
from pyproj import Transformer
site, npz, sid, outdir = sys.argv[1:5]; sys.argv = sys.argv[:1]
exec(open('/home/claude/dash/depth2.py').read().split('def run(tag):')[0])
UPDEM = '/mnt/user-data/uploads/Upper-Providence-Model/_xfer/UP_dem_2m_ft.tif'
def ground_up(tr, h, w):
    out = np.full((h, w), np.nan, 'float32')
    with rasterio.open(UPDEM) as r:
        reproject(rasterio.band(r, 1), out, dst_transform=tr, dst_crs=3857, resampling=Resampling.bilinear, src_nodata=r.nodata, dst_nodata=np.nan)
    return out
GROUND = ground_up if site == 'UP' else ground

C = np.load(npz); t = Transformer.from_crs(2272, 3857, always_xy=True)
cx, cy = t.transform(C['xy'][:, 0].astype('float64'), C['xy'][:, 1].astype('float64'))
ok = np.isfinite(C['wse']) & (C['wse'] > -1000) & np.isfinite(cx)
x0, y0, x1, y1 = cx[ok].min() - 60, cy[ok].min() - 60, cx[ok].max() + 60, cy[ok].max() + 60
c0 = int(math.floor((x0 + O) / RES)) // 256 * 256; c1 = (int(math.ceil((x1 + O) / RES)) // 256 + 1) * 256
r0 = int(math.floor((O - y1) / RES)) // 256 * 256; r1 = (int(math.ceil((O - y0) / RES)) // 256 + 1) * 256
W, H = c1 - c0, r1 - r0; tr = Affine(RES, 0, -O + c0 * RES, 0, -RES, O - r0 * RES)
f = LinearNDInterpolator(np.c_[cx[ok], cy[ok]], C['wse'][ok].astype('float64'))
hc, wc = H // CO + 2, W // CO + 2
gx = tr.c + (np.arange(wc) * CO + 0.5) * RES; gy = tr.f - (np.arange(hc) * CO + 0.5) * RES
Wc = np.empty((hc, wc), 'float32'); In = np.empty((hc, wc), bool); kt = cKDTree(np.c_[cx[ok], cy[ok]])
for i in range(0, hc, 256):
    X, Y = np.meshgrid(gx, gy[i:i + 256]); Wc[i:i + 256] = f(X, Y)
    d, _ = kt.query(np.c_[X.ravel(), Y.ravel()]); In[i:i + 256] = (d < 100 * 0.3048 / math.cos(math.radians(40))).reshape(X.shape)
D = np.zeros((H, W), 'uint16')
for a in range(0, H, 1024):
    h = min(1024, H - a); ts = tr * Affine.translation(0, a); G = GROUND(ts, h, W)
    rr, cc = np.mgrid[a:a + h, 0:W]
    Ws = ndimage.map_coordinates(Wc, [rr / CO, cc / CO], order=1, mode='nearest', cval=np.nan).astype('float32')
    ins = ndimage.map_coordinates(In.astype('uint8'), [rr / CO, cc / CO], order=0, mode='nearest') == 1
    d = Ws - G; d[~ins | ~np.isfinite(d)] = 0
    D[a:a + h] = np.clip(np.round(d * 100), 0, 65000).astype('uint16') * (d >= MIN_FT)
wet = D > 0; lab, n = ndimage.label(wet, structure=np.ones((3, 3), bool))
lat = Transformer.from_crs(3857, 4326, always_xy=True).transform((x0 + x1) / 2, (y0 + y1) / 2)[1]
ga = (RES * math.cos(math.radians(lat))) ** 2
if n:
    sz = ndimage.sum(wet, lab, np.arange(1, n + 1)) * ga / 4046.86; keep = np.zeros(n + 1, bool); keep[1:] = sz >= SPECK_AC; D[~keep[lab]] = 0
tag = f'{site}_{sid}'
prof = dict(driver='GTiff', height=H, width=W, count=1, dtype='uint16', crs='EPSG:3857', transform=tr, nodata=0, compress='deflate', predictor=2, tiled=True, blockxsize=256, blockysize=256)
with rasterio.open(f'd2/{tag}.tif', 'w', **prof) as o: o.write(D, 1)
ac = float((D > 0).sum() * ga / 4046.86)
print(tag, 'acres 0.25+', round(ac), 'max ft', round(D.max() / 100, 1), flush=True)
import shutil
if os.path.isdir(outdir): shutil.rmtree(outdir)
subprocess.run(['python3', '/home/claude/dash/tiles.py', sid, sid, site, outdir], check=True)
