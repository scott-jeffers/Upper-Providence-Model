// Builds closures/_site from Dashboard/.
//   node build.mjs        test copy: "/" = public view, "/eoc" = staff view, both labeled TEST
//   node build.mjs live   live EOC: "/eoc" = staff view; "/" sends people to the live public map on GitHub Pages
import {cpSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
const LIVE = process.argv[2] === 'live', SITE = 'https://upper-providence.flood-atlas.com/';
const here = new URL('./', import.meta.url), site = new URL('_site/', here);
rmSync(site, {recursive: true, force: true}); mkdirSync(site);
cpSync(new URL('../Dashboard/', here), site, {recursive: true, filter: s => !/\/Dashboard\/(tools|README\.md)/.test(s)});
for (const f of ['road_names.json', 'eoc_notice.js']) cpSync(new URL('web/' + f, here), new URL(f, site));

let html = readFileSync(new URL('index.html', site), 'utf8');
const swap = (from, to) => { const out = html.replace(from, to); if (out === html) throw new Error('index.html changed, cannot find: ' + from); html = out; };
// township gauge readings are committed every 15 minutes on the live site, so read them there rather than from this copy
swap('"live": "data/live/township_gauges.json"', `"live": "${SITE}Dashboard/data/live/township_gauges.json"`);
swap('</head>', '<meta name="robots" content="noindex,nofollow">\n</head>');
const page = (mode, title) => { const h = html; if (mode === 'eoc') { swap('data-page="upper-providence" data-strip>', 'data-page="upper-providence" data-strip data-no-terms>'); swap('</body>', '<script src="eoc_notice.js"></script>\n</body>'); } swap(/window\.PINS=\{.*?\};/, `window.PINS=${JSON.stringify({mode, test: !LIVE})};`); swap(/<title>.*?<\/title>/, `<title>${LIVE ? '' : 'TEST: '}${title}</title>`); const out = html; html = h; return out; };
writeFileSync(new URL('eoc.html', site), page('eoc', 'EOC road closures, Upper Providence'));
writeFileSync(new URL('index.html', site), LIVE ? `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Upper Providence Flood Watch</title><meta http-equiv="refresh" content="0; url=${SITE}"></head><body><p><a href="${SITE}">Open the Upper Providence Flood Watch</a></p></body></html>\n` : page('public', 'Upper Providence Flood Watch'));
writeFileSync(new URL('_headers', site), '/*\n  X-Robots-Tag: noindex, nofollow\n  X-Frame-Options: SAMEORIGIN\n  Referrer-Policy: strict-origin-when-cross-origin\n');
console.log(`built closures/_site (${LIVE ? 'live EOC' : 'test'})`);
