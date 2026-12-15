// Static checks: JS syntax for every file, manifest sanity, icons present. Run: npm run check
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const js = ['server/index.js', 'extension/statsight-core.js', 'extension/background.js', 'extension/content.js', 'extension/popup.js', 'extension/statsight-card.js', 'web/sandbox.js'];
let failed = 0;
for (const f of js) {
  try { execFileSync(process.execPath, ['--check', path.join(root, f)], { stdio: 'pipe' }); console.log('ok   ', f); }
  catch (e) { failed++; console.error('FAIL ', f, '\n' + e.stderr); }
}
const m = JSON.parse(fs.readFileSync(path.join(root, 'extension/manifest.json'), 'utf8'));
const must = (cond, msg) => { if (!cond) { failed++; console.error('FAIL ', msg); } else console.log('ok   ', msg); };
must(m.manifest_version === 3, 'manifest is MV3');
must(JSON.stringify(m.host_permissions) === JSON.stringify(['https://api.centaur.io/*']), 'host_permissions limited to https://api.centaur.io/*');
must(JSON.stringify(m.permissions) === JSON.stringify(['storage']), 'permissions are only [storage]');
must((m.permissions || []).includes('storage'), 'storage permission');
const refs = [m.background.service_worker, m.action.default_popup, ...Object.values(m.icons), ...m.content_scripts.flatMap((c) => [...c.js, ...c.css])];
for (const r of refs) must(fs.existsSync(path.join(root, 'extension', r)), 'manifest file exists: ' + r);
must(m.content_scripts[0].matches.includes('https://x.com/*') && m.content_scripts[0].matches.includes('https://twitter.com/*'), 'content script matches x.com + twitter.com');
// The API key must never be committed: scan tracked-style files for key-like values from the environment
const envKey = process.env.CENTAUR_API_KEY;
if (envKey && envKey.length > 8) {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.name === 'node_modules' || e.name === '.git' ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const leaks = walk(root).filter((f) => !f.endsWith('.png') && !f.endsWith('.zip') && !/(^|\/)\.env$/.test(f) && fs.readFileSync(f, 'utf8').includes(envKey));
  must(leaks.length === 0, 'API key from env not present in any project file' + (leaks.length ? ': ' + leaks.join(', ') : ''));
}
if (failed) { console.error(failed + ' check(s) failed'); process.exit(1); }
console.log('All checks passed');
