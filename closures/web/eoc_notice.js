/* The EOC page's own opening notice. It replaces the residents' one (flood-atlas.com/shared/terms.js), which says not to use the site
   in an emergency. The license and liability terms are the same. Change VERSION only when the wording changes: staff are then asked again. */
(function () {
'use strict';
const KEY = 'eoc-notice', VERSION = '2026-12-24', TERMS = 'https://flood-atlas.com/license.html';
try { if (localStorage.getItem(KEY) === VERSION) return; } catch { /* storage is off: show it each visit */ }
const box = document.createElement('dialog'); box.className = 'rc-notice'; box.setAttribute('aria-labelledby', 'rcNotice');
box.innerHTML = `<h2 id="rcNotice" tabindex="-1" autofocus>For EOC staff: this tool is in development</h2>
<ul><li><b>Don't rely on it alone.</b> It can be wrong, out of date or offline. Keep using your normal radio, dispatch and road closure procedures.</li>
<li><b>Pins are only what staff enter.</b> A road with no pin may still be flooded or closed. Pins marked public show on the public map right away.</li>
<li><b>The flood maps and depths are model estimates,</b> not engineering advice. Confirm conditions in the field.</li>
<li><b>Everything is provided as is.</b> As far as the law allows, you agree not to hold Anthropocene Engineering, LLC or Scott Jeffers liable, or bring a claim against them, over anything on this site.</li></ul>
<p><a href="${TERMS}#terms">Read the full terms</a> or <a href="${TERMS}">the license</a>. You don't have to agree first.</p><div><button type="button" class="rc-btn go">I agree</button></div>`;
let agreed = false;
box.querySelector('button').onclick = () => { agreed = true; try { localStorage.setItem(KEY, VERSION); } catch { /* asked again next visit */ } box.close(); box.remove(); };
box.addEventListener('cancel', e => e.preventDefault()); box.addEventListener('close', () => { if (!agreed) box.showModal(); });
document.body.append(box); box.showModal();
})();
