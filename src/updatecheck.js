// Manuelle Update-Pruefung: wird nur auf Knopfdruck ausgeloest, nie automatisch.
// Fragt die oeffentliche GitHub-Release-Schnittstelle ab und sendet dabei keine Nutzerdaten (nur die Anfrage selbst).
const https = require('https');

const API = 'https://api.github.com/repos/Wacker-VT/Wacker-VT-Jingleplayer/releases/latest';
const PAGE = 'https://github.com/Wacker-VT/Wacker-VT-Jingleplayer/releases/latest';

function parse(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v || '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function newer(a, b) { // ist a neuer als b?
  for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i]; }
  return false;
}

function fetchLatest() {
  return new Promise((resolve, reject) => {
    const req = https.get(API, { headers: { 'User-Agent': 'wvt-jingle-player', Accept: 'application/vnd.github+json' }, timeout: 8000 }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
      res.on('end', () => {
        if (res.statusCode === 404) return resolve({ none: true });
        if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode));
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function check(current, fetcher) {
  try {
    const rel = await (fetcher || fetchLatest)();
    if (rel.none) return { ok: true, state: 'none', current, url: PAGE };
    const latest = parse(rel.tag_name), cur = parse(current);
    if (!latest || !cur) return { ok: false, error: 'version' };
    const tag = String(rel.tag_name).replace(/^v/, '');
    return { ok: true, state: newer(latest, cur) ? 'newer' : 'current', current, latest: tag, url: PAGE };
  } catch (e) {
    return { ok: false, error: 'network' };
  }
}

module.exports = { check, parse, newer, PAGE };
