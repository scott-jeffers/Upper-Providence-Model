"""Apply the Flood Atlas display rule to a Valley Creek dashboard scenario file, in place: flooding is water 0.25 ft
deep or more, and isolated wet specks smaller than a quarter acre (rain-on-grid speckle) are removed. Nothing else.
usage: python3 clean_scenario.py _unused scenario.js [scenario.js ...]"""
import sys, io, json, base64, math, numpy as np, geopandas as gpd
from PIL import Image
from scipy import ndimage
from rasterio.features import rasterize
from rasterio.transform import from_bounds
from pyproj import Transformer

T = Transformer.from_crs(4326, 3857, always_xy=True)
MIN_FT = 0.25   # flooding is water a quarter foot deep or more
bins = [0.25, 0.5, 1, 2, 3, 5, 1e9]
cols = [(173, 216, 240, 150), (116, 180, 230, 175), (49, 130, 206, 195), (20, 90, 180, 210), (8, 48, 140, 225), (60, 10, 110, 235)]
png = lambda a, mode: 'data:image/png;base64,' + base64.b64encode((lambda b: (Image.fromarray(a, mode).save(b, 'PNG', optimize=True), b.getvalue())[1])(io.BytesIO())).decode()

for path in sys.argv[2:]:
    txt = open(path).read(); head = txt[:txt.index('=', txt.index(']')) + 1]
    j = json.loads(txt[len(head):].strip().rstrip(';'))
    v = np.array(Image.open(io.BytesIO(base64.b64decode(j['value_png'].split(',')[1]))).convert('L'))
    k = j['value_scale']; D = np.where(v >= 250, np.nan, v * k).astype('float32')
    (s, w), (n, e) = j['bounds']; x0, y0 = T.transform(w, s); x1, y1 = T.transform(e, n)
    H, W = v.shape; tr = from_bounds(x0, y0, x1, y1, W, H); px = (x1 - x0) / W
    # ground area of one pixel (web mercator stretches by 1/cos(lat))
    pa = (px * math.cos(math.radians((s + n) / 2))) ** 2 * 10.7639 / 43560
    before = np.isfinite(D) & (D >= MIN_FT)
    wet = before
    lab, nl = ndimage.label(wet, structure=np.ones((3, 3)))
    sz = ndimage.sum(wet, lab, np.arange(1, nl + 1)) * pa
    ok = np.zeros(nl + 1, bool); ok[1:] = sz >= 0.25
    keep = ok[lab] & wet
    D2 = np.where(keep, D, np.nan)
    val = np.where(np.isfinite(D2), np.clip(np.round(D2 / k), 0, 254), 255).astype('uint8')
    rgba = np.zeros((H, W, 4), 'uint8')
    for i, c in enumerate(cols): rgba[(D2 >= bins[i]) & (D2 < bins[i + 1])] = c
    j['value_png'] = png(val, 'L'); j['depth_png'] = png(rgba, 'RGBA')
    st = j.setdefault('stats', {})
    st['flooded_acres_0p5ft'] = round(float(keep.sum() * pa), 1)
    j.setdefault('meta', {})['display_rule'] = '0.25 ft+, specks under 1/4 acre removed'
    open(path, 'w').write(head + json.dumps(j, separators=(',', ':')) + ';\n')
    print(path.split('/')[-1], 'acres %.2fft+ before %.0f after %.0f' % (MIN_FT, before.sum() * pa, keep.sum() * pa))
