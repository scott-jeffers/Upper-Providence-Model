// Builds closures/_site: a copy of Dashboard/ with the pins added.  "/" = public view, "/eoc" = staff view.
// Dashboard/ itself is not changed, so the live site keeps working as it is.
import {cpSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
const here = new URL('./', import.meta.url), site = new URL('_site/', here);
rmSync(site, {recursive: true, force: true}); mkdirSync(site);
cpSync(new URL('../Dashboard/', here), site, {recursive: true, filter: s => !/\/Dashboard\/(tools|README\.md)/.test(s)});
for (const f of ['pins.js', 'pins.css', 'road_names.json']) cpSync(new URL('web/' + f, here), new URL(f, site));

let html = readFileSync(new URL('index.html', site), 'utf8');
const swap = (from, to) => { if (!html.includes(from)) throw new Error('index.html changed, cannot find: ' + from); html = html.replace(from, to); };
// township gauge readings are committed every 15 minutes on the live site, so read them there rather than from this copy
swap('"live": "data/live/township_gauges.json"', '"live": "https://upper-providence.flood-atlas.com/Dashboard/data/live/township_gauges.json"');
swap('</head>', '<meta name="robots" content="noindex,nofollow">\n<link rel="stylesheet" href="/pins.css">\n</head>');
const page = (mode, title) => html.replace(/<title>.*?<\/title>/, `<title>${title}</title>`).replace('</body>', `<script>window.PINS={mode:'${mode}'};</script>\n<script src="/pins.js"></script>\n</body>`);
writeFileSync(new URL('index.html', site), page('public', 'TEST: Upper Providence Flood Watch'));
writeFileSync(new URL('eoc.html', site), page('eoc', 'TEST: EOC road closures'));
writeFileSync(new URL('_headers', site), '/*\n  X-Robots-Tag: noindex, nofollow\n  X-Frame-Options: SAMEORIGIN\n  Referrer-Policy: strict-origin-when-cross-origin\n');
console.log('built closures/_site');
