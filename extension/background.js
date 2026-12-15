// StatSight service worker.
// Two modes (chosen in the popup, stored in chrome.storage.local):
//   hosted — proxies requests to the SS backend URL (default http://localhost:3000)
//   direct — "use my own API key": calls https://api.centaur.io/v2 itself with the x-api-key header,
//            building the same payloads as the server via the shared statsight-core.js module.
// The API key lives only in chrome.storage.local, is restricted to trusted extension contexts (not content
// scripts), is never logged, and is only ever sent to api.centaur.io.
importScripts('statsight-core.js');
const Core = self.StatSightCore;

const SYNC_DEFAULTS = { backend: 'http://localhost:3000', badges: true, tickers: true };
const sessionStore = chrome.storage.session
  ? { get: async (k) => (await chrome.storage.session.get(k))[k], set: (k, v) => chrome.storage.session.set({ [k]: v }) }
  : null;

try { chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }); } catch (e) { /* older Chrome */ }

chrome.runtime.onInstalled.addListener(async () => {
  const cur = await chrome.storage.sync.get(SYNC_DEFAULTS);
  await chrome.storage.sync.set({ ...SYNC_DEFAULTS, ...cur });
});

// ----- direct mode engine (rebuilt whenever the key changes) -----
let engine = null; // { key, client, ss }
function directEngine(key) {
  if (engine && engine.key === key) return engine;
  const client = Core.createClient({ getKey: () => key, session: sessionStore });
  engine = { key, client, ss: Core.createStatSight(client, { session: sessionStore }) };
  return engine;
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.apiKey || changes.mode)) { engine = null; if (sessionStore) chrome.storage.session.clear().catch(() => {}); }
});

async function config() {
  const [s, l] = await Promise.all([chrome.storage.sync.get(SYNC_DEFAULTS), chrome.storage.local.get({ mode: 'hosted', apiKey: '' })]);
  return { backend: String(s.backend || SYNC_DEFAULTS.backend).replace(/\/+$/, ''), mode: l.mode === 'direct' ? 'direct' : 'hosted', apiKey: l.apiKey || '' };
}

const fail = (err) => ({ ok: false, status: err.status || 0, code: err.code || 'ERROR', error: err.message || 'Lookup failed' });

async function hostedFetch(cfg, path) {
  try {
    const res = await fetch(cfg.backend + path, { headers: { accept: 'application/json' } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, code: body.error && body.error.code, error: (body.error && body.error.message) || 'HTTP ' + res.status };
    return { ok: true, data: body };
  } catch (e) {
    return { ok: false, status: 0, code: 'BACKEND_DOWN', error: 'StatSight backend unreachable at ' + cfg.backend + ' — check the URL in the extension popup, or switch to "My own API key".' };
  }
}

async function directFetch(cfg, path) {
  if (!cfg.apiKey) return { ok: false, status: 401, code: 'NO_API_KEY', error: 'No API key saved. Open the StatSight popup, choose "My own API key" and save your key.' };
  const { ss } = directEngine(cfg.apiKey);
  try {
    let m;
    if (path === '/api/handles') return { ok: true, data: await ss.handlesPayload() };
    if (path === '/api/featured') return { ok: true, data: await ss.featuredPayload() };
    if ((m = path.match(/^\/api\/trader\/([^/?#]+)/))) return { ok: true, data: await ss.traderPayload(decodeURIComponent(m[1])) };
    if ((m = path.match(/^\/api\/ticker\/([^/?#]+)/))) {
      const s = decodeURIComponent(m[1]).replace(/^\$/, '');
      if (!/^[A-Za-z0-9._-]{1,15}$/.test(s)) return { ok: false, status: 400, code: 'BAD_TICKER', error: 'Invalid ticker' };
      return { ok: true, data: await ss.tickerPayload(s) };
    }
    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Unknown endpoint' };
  } catch (err) { return fail(err); }
}

async function status() {
  const cfg = await config();
  if (cfg.mode === 'direct') {
    if (!cfg.apiKey) return { mode: 'direct', connected: false, code: 'NO_API_KEY', message: 'Direct mode: no API key saved yet.' };
    try {
      const { client, ss } = directEngine(cfg.apiKey);
      await client.verifyKey();
      ss.ensureIndex().catch(() => {}); // warm the handle index in the background; don't make the status check wait for it
      const idx = ss.indexStatus().handles ? ss.indexStatus() : null;
      return { mode: 'direct', connected: true, handles: idx ? idx.handles : null, message: 'Direct · connected to api.centaur.io' + (idx ? ' · ' + idx.handles + ' tracked X handles' : '') };
    } catch (err) { return { mode: 'direct', connected: false, code: err.code, message: err.message }; }
  }
  const r = await hostedFetch(cfg, '/api/health');
  if (!r.ok) return { mode: 'hosted', connected: false, code: r.code, message: r.error };
  const h = r.data;
  return { mode: 'hosted', connected: h.status === 'ok', handles: h.index && h.index.handles, message: (h.status === 'ok' ? 'Hosted · connected to ' + cfg.backend : 'Hosted backend is up but the data API is degraded') + (h.index ? ' · ' + h.index.handles + ' tracked X handles' : '') };
}

// Test a key (typed in the popup, not necessarily saved) without touching saved state.
async function testKey(key) {
  const k = String(key || '').trim();
  if (!k) return { ok: false, code: 'NO_API_KEY', error: 'Enter your API key first.' };
  try {
    const client = Core.createClient({ getKey: () => k }); // no cache persistence for an unsaved key
    const r = await client.verifyKey();
    return { ok: true, message: 'Key works — the API accepted it' + (r.sample ? ' (sample trader: ' + r.sample + ')' : '') + '.' };
  } catch (err) { return { ok: false, code: err.code, error: err.message }; }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;
  if (msg.type === 'ss-fetch' && typeof msg.path === 'string' && msg.path.startsWith('/api/')) {
    config().then((cfg) => (cfg.mode === 'direct' ? directFetch(cfg, msg.path) : hostedFetch(cfg, msg.path))).then(sendResponse, (e) => sendResponse(fail(e)));
    return true;
  }
  if (msg.type === 'ss-status') { status().then(sendResponse, (e) => sendResponse({ connected: false, message: e.message })); return true; }
  if (msg.type === 'ss-test-saved') { config().then((c) => testKey(c.apiKey)).then(sendResponse, (e) => sendResponse({ ok: false, error: e.message })); return true; }
  if (msg.type === 'ss-test-key') { testKey(msg.key).then(sendResponse, (e) => sendResponse({ ok: false, error: e.message })); return true; }
  return false;
});
