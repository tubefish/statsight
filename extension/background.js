// StatSight service worker.
// The extension always uses the hosted StatSight backend (URL stored in chrome.storage.sync, default http://localhost:3000).
// The backend holds the API key server-side; users never enter a key.
const SYNC_DEFAULTS = { backend: 'http://localhost:3000', badges: true, tickers: true };

// One-time cleanup: remove any API key / mode a user saved in earlier versions (own-key mode no longer exists).
async function clearStoredKey() {
  try { await chrome.storage.local.remove(['apiKey', 'mode']); } catch (e) { /* ignore */ }
  try { if (chrome.storage.session) await chrome.storage.session.clear(); } catch (e) { /* ignore */ }
}

chrome.runtime.onInstalled.addListener(async () => {
  const cur = await chrome.storage.sync.get(SYNC_DEFAULTS);
  await chrome.storage.sync.set({ ...SYNC_DEFAULTS, ...cur });
  await clearStoredKey();
});
chrome.runtime.onStartup.addListener(() => { clearStoredKey(); });

async function config() {
  const s = await chrome.storage.sync.get(SYNC_DEFAULTS);
  return { backend: String(s.backend || SYNC_DEFAULTS.backend).replace(/\/+$/, '') };
}

const fail = (err) => ({ ok: false, status: err.status || 0, code: err.code || 'ERROR', error: err.message || 'Lookup failed' });

async function hostedFetch(cfg, path) {
  try {
    const res = await fetch(cfg.backend + path, { headers: { accept: 'application/json' } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, code: body.error && body.error.code, error: (body.error && body.error.message) || 'HTTP ' + res.status };
    return { ok: true, data: body };
  } catch (e) {
    return { ok: false, status: 0, code: 'BACKEND_DOWN', error: 'StatSight backend unreachable at ' + cfg.backend + ' — check the backend URL in the extension popup.' };
  }
}

async function status() {
  const cfg = await config();
  const r = await hostedFetch(cfg, '/api/health');
  if (!r.ok) return { connected: false, code: r.code, message: r.error };
  const h = r.data;
  return { connected: h.status === 'ok', handles: h.index && h.index.handles, message: (h.status === 'ok' ? 'Connected to ' + cfg.backend : 'Backend is up but the data API is degraded') + (h.index ? ' · ' + h.index.handles + ' tracked X handles' : '') };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;
  if (msg.type === 'ss-fetch' && typeof msg.path === 'string' && msg.path.startsWith('/api/')) {
    config().then((cfg) => hostedFetch(cfg, msg.path)).then(sendResponse, (e) => sendResponse(fail(e)));
    return true;
  }
  if (msg.type === 'ss-status') { status().then(sendResponse, (e) => sendResponse({ connected: false, message: e.message })); return true; }
  return false;
});
