# Road closure pins (test)

A test copy of Upper Providence Flood Watch with pins for placed barricades and confirmed road closures.
The live site (`Dashboard/`, GitHub Pages from `main`) is not changed by anything here.

| Page | Who | What |
|---|---|---|
| `/` | anyone with the link | Read-only map. No staff names or notes. |
| `/eoc` | staff with the EOC code | Add, edit, move, reopen, delete, undo, log. |

- **Timer:** a pin runs 24 hours unless staff pick another time. After that it stays on both maps in gray as "Not recently confirmed" until staff confirm it or mark the road reopened. It never disappears by itself.
- **Sign-in:** name plus one shared EOC code, good for 12 hours. Eight wrong codes from one connection locks sign-in for 15 minutes.
- **Two people editing one pin:** the second save is refused and the newer version is shown.

## Parts
`build.mjs` copies `Dashboard/` into `_site/` and adds `web/pins.js` and `web/pins.css`. `worker.js` is the API. `schema.sql` is the D1 database.
`web/road_names.json` fills in the road name; road names © OpenStreetMap contributors (ODbL), from OpenFreeMap tiles.

## Run it locally
```
npm ci
npm test
npx wrangler d1 execute DB --local --file schema.sql
npx wrangler dev
```
Local sign-in needs a code in the local database too (add `--local` in place of `--remote` below).

## Deploy
Pushing to the branch `eoc-pins-test` runs `.github/workflows/pins-test.yml`. It needs the repository secret `CLOUDFLARE_API_TOKEN`.

## Change the EOC code
The database keeps only a salted hash. Changing the code signs everyone out.
```
EOC_CODE='new code' node -e "import('./worker.js').then(async m => { const s = require('crypto').randomBytes(16).toString('hex'); console.log(s + ':' + await m.hashCode(process.env.EOC_CODE, s)); })"
npx wrangler d1 execute DB --remote --command "INSERT OR REPLACE INTO config (key, value) VALUES ('eoc_code', 'PASTE THE LINE ABOVE')"
```

## Before real use
Decide with the township who may sign in, and replace the shared code with a sign-in per person. Move the pins onto the live page, with its own database, and remove the TEST label and `noindex`.
