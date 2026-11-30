"""Fetch Upper Providence Township's Konect GDS river gauges (stage only) into
Dashboard/data/live/township_gauges.json. Run by the GitHub Action every 15 min.
Konect's API needs the public kiosk's session cookie and does not allow browser
cross-origin calls, so the dashboard reads this file instead of calling Konect."""
import json, os, sys, time, urllib.request, http.cookiejar, datetime as dt
KIOSK = 'https://app.konectgds.com/kiosk/6ebf60c4-45aa-4e71-9908-1d0b3754d321'
API = 'https://app.konectgds.com/api/'
GAUGES = {
    'perk_arcola': {'name': 'Perkiomen Creek at Arcola Road Bridge', 'table': '256cf58e-311f-4ad3-9060-3830416fdc69', 'lat': 40.153181, 'lon': -75.455894},
    'schuyl_rt29': {'name': 'Schuylkill River at Rt. 29 Bridge', 'table': 'aef9373e-d2f0-49a6-91ea-11df43b0b596', 'lat': 40.135619, 'lon': -75.508225},
}
OUT = os.path.join(os.path.dirname(__file__), '..', 'Dashboard', 'data', 'live', 'township_gauges.json')
cj = http.cookiejar.CookieJar(); op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
op.addheaders = [('User-Agent', 'UpperProvidence-FloodWatch/1.0 (+https://scott-jeffers.github.io/Upper-Providence-Model/)')]
def post(path, body):
    req = urllib.request.Request(API + path, data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'}, method='POST')
    with op.open(req, timeout=60) as r: return json.loads(r.read().decode())
for attempt in range(3):
    try: op.open(KIOSK, timeout=60).read(); break
    except Exception as e:
        if attempt == 2: print('kiosk unreachable', e); sys.exit(1)
        time.sleep(10)
out = {'source': KIOSK, 'fetched_utc': dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'gauges': {}}
for k, g in GAUGES.items():
    rec = dict(name=g['name'], lat=g['lat'], lon=g['lon'], param='Stage', units='ft (gauge datum)')
    try:
        rows = post('ChartData/' + g['table'], {'widgetType': 'line-chart', 'select': ['timestamputc', 'Stage'], 'utcOffset': 0, 'top': 24 * 7})
        rows = sorted([[int(t), round(float(v), 3)] for t, v in rows if v is not None])
        # ChartData times carry the station's local-time offset; re-anchor them to the
        # true UTC time of the latest reading that GaugeData reports (ISO with offset).
        last = post('GaugeData/' + g['table'], {'select': ['timestamp'], 'top': 1, 'datetimeFormat': 'yyyy-MM-ddTHH:mm:ssK'})
        if rows and last:
            true_ms = int(dt.datetime.fromisoformat(str(last[0])).timestamp() * 1000)
            shift = true_ms - rows[-1][0]
            if abs(shift) <= 14 * 3600 * 1000 and shift % (1800 * 1000) == 0:
                rows = [[t + shift, v] for t, v in rows]
        rec['series'] = rows                                   # [ms since epoch UTC, stage ft], hourly
        # surveyed water-surface elevation (NAVD88) from the same logger: gives the gauge datum
        try:
            el = post('GaugeData/' + g['table'], {'select': ['timestamp', 'Stage', 'Elevation'], 'top': 1, 'datetimeFormat': 'yyyy-MM-ddTHH:mm:ssK'})
            if el and el[1] is not None and el[2] is not None:
                rec['elevation_navd88'] = round(float(el[2]), 3); rec['datum_navd88'] = round(float(el[2]) - float(el[1]), 3)
        except Exception: pass
        if rows: rec['latest'] = {'t': dt.datetime.fromtimestamp(rows[-1][0] / 1000, dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'stage': rows[-1][1]}
    except Exception as e:
        rec['error'] = str(e)[:200]
    out['gauges'][k] = rec
old = None
if os.path.exists(OUT):
    try: old = json.load(open(OUT))
    except Exception: pass
same = old and all(old['gauges'].get(k, {}).get('series') == v.get('series') and old['gauges'].get(k, {}).get('datum_navd88') == v.get('datum_navd88') for k, v in out['gauges'].items())
if same: print('no new readings'); sys.exit(0)
os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump(out, open(OUT, 'w'), separators=(',', ':'))
print('updated', {k: v.get('latest') for k, v in out['gauges'].items()})
