// StatSight service worker.
// The extension always uses the hosted StatSight backend (URL stored in chrome.storage.sync, default https://statsight-nrh8.onrender.com).
// The backend holds the API key server-side; users never enter a key.
const FETCH_TIMEOUT_MS = 90_000; // >= 60s so a cold start doesn't error
const SYNC_DEFAULTS = { backend: 'https://statsight-nrh8.onrender.com', badges: true, tickers: true };

// One-time cleanup: remove any API key / mode a user saved in earlier versions (own-key mode no longer exists).
async function clearStoredKey() {
  try { await chrome.storage.local.remove(['apiKey', 'mode']); } catch (e) { /* ignore */ }
  try { if (chrome.storage.session) await chrome.storage.session.clear(); } catch (e) { /* ignore */ }
}

chrome.runtime.onInstalled.addListener(async () => {
  const cur = await chrome.storage.sync.get(SYNC_DEFAULTS);
  const next = { ...SYNC_DEFAULTS, ...cur };
  // Migrate users still on the old local default to the hosted Render backend; keep any custom backend URL.
  if (/^http:\/\/localhost:3000\/?$/.test(String(next.backend || '').trim())) next.backend = SYNC_DEFAULTS.backend;
  await chrome.storage.sync.set(next);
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
    // Allow for a cold start on the free hosting tier (can take ~30-60s).
    const res = await fetch(cfg.backend + path, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, code: body.error && body.error.code, error: (body.error && body.error.message) || 'HTTP ' + res.status };
    return { ok: true, data: body };
  } catch (e) {
    if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return { ok: false, status: 0, code: 'BACKEND_TIMEOUT', error: 'The StatSight backend at ' + cfg.backend + ' did not respond within ' + Math.round(FETCH_TIMEOUT_MS / 1000) + 's — please try again.' };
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
