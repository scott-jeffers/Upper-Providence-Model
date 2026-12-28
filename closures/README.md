# Road closure pins

Pins for placed barricades and confirmed road closures on the Upper Providence Flood Watch.

| | Public map (read-only, no staff names or notes) | EOC page (add, edit, move, reopen, delete, undo, log) |
|---|---|---|
| Live | https://upper-providence.flood-atlas.com/ | https://upper-providence.flood-atlas.com/eoc/ (opens `flood-watch-pins` on Cloudflare) |
| Test | https://flood-watch-pins-test.scott-jeffers.workers.dev/ | the same address with `/eoc` |

Live and test have separate databases and separate EOC codes.
The public map shows nothing about closures until a pin is posted, because "no closures" could be read as "all roads are open".

- **Timer:** a pin runs 24 hours unless staff pick another time. After that it stays on both maps in gray as "Not recently confirmed" until staff confirm it or mark the road reopened. If nobody touches it for 7 more days it comes off both maps, but stays in the database. A pin set to "No timer" never hides. To change the 24 hours or the 7 days, edit `DEFAULT_HOURS` and `HIDE_DAYS` at the top of `worker.js`.
- **Sign-in:** name plus one shared EOC code, good for 12 hours. Eight wrong codes from one connection locks sign-in for 15 minutes.
- **Two people editing one pin:** the second save is refused and the newer version is shown.

## Parts
- `Dashboard/pins.js`, `Dashboard/pins.css`: the pins, used by the public map and the EOC page.
- `worker.js`: the API. `schema.sql`: the D1 database. `wrangler.jsonc`: test at the top level, live under `env.live`.
- `conditions.js`: saves river levels, recent rain and the NWS forecasts with each pin.
- `gauges.js`: reads the township's Konect river gauges every 15 minutes (Cloudflare timer) and serves them at `/api/public/township-gauges`, for the map and for `conditions.js`. If that stops for 40 minutes it uses the copy that the GitHub Action still writes to `Dashboard/data/live/`, when that is newer.
- `build.mjs`: builds `_site/` from `Dashboard/` (`node build.mjs` = test, `node build.mjs live` = live EOC page).
- `web/eoc_notice.js`: the EOC page's opening notice. `eoc/` at the top of the repository is the short link.
- `web/road_names.json` fills in the road name; road names © OpenStreetMap contributors (ODbL), from OpenFreeMap tiles.

## What is kept
Nothing is erased: a deleted or reopened pin is only marked, and `events` keeps a full copy of the pin at every change.
When a pin is added, confirmed, closed again or reopened, `conditions` gets one row of JSON: river stage, flow and NWS river forecast (Pottstown, Graterford), rain in the last 1, 6 and 24 hours (three USGS gauges), NWS forecast rain at the pin (next 6, 24 and 72 hours), active NWS alerts, and the township gauges. In rows with `"v": 1`, the forecast amounts labeled `in_next_24h` and `in_next_72h` started when the 6-hour window ended, not at the pin time, and are map steps rather than exact amounts. Rows with `"v": 2` count from the pin time.
It is fetched after the save has answered. A source that can't be reached is tried twice, then listed under `missing`.
The time is when staff entered the pin, which can be later than when the road closed. Join to `events` on `pin_id` and `at`.

## Run it locally
```
npm ci
npm test
npx wrangler d1 execute DB --local --file schema.sql
npx wrangler dev
```
Local sign-in needs a code in the local database too (add `--local` in place of `--remote` below).

## Deploy
Both use the repository secret `CLOUDFLARE_API_TOKEN`.
- Live: a push to `main` that changes `Dashboard/` or `closures/` runs `.github/workflows/pins-live.yml`. GitHub Pages publishes the public map as usual.
- Test: a push to `eoc-pins-test` runs `.github/workflows/pins-test.yml`.

## Change the EOC code
The database keeps only a salted hash. Changing the code signs everyone out. For the live code add `--env live` to the last command.
```
EOC_CODE='new code' node -e "import('./worker.js').then(async m => { const s = require('crypto').randomBytes(16).toString('hex'); console.log(s + ':' + await m.hashCode(process.env.EOC_CODE, s)); })"
npx wrangler d1 execute DB --remote --command "INSERT OR REPLACE INTO config (key, value) VALUES ('eoc_code', 'PASTE THE LINE ABOVE')"
```

## Not done yet
Everyone shares one EOC code, so the names in the log are whatever staff type. A sign-in per person is the next step before wider use.
