// StatSight popup: connection status, quick lookup, and a settings view (display toggles, theme, source link).
const SYNC_DEFAULTS = { backend: 'https://statsight-nrh8.onrender.com', badges: true, tickers: true, theme: 'auto' };
const $ = (id) => document.getElementById(id);
const send = (msg) => new Promise((resolve) => chrome.runtime.sendMessage(msg, (res) => resolve(chrome.runtime.lastError ? { ok: false, error: 'Extension is restarting — try again.' } : res)));
const WAKING = 'Waking up the server, this can take ~30s…';
const lightMq = window.matchMedia('(prefers-color-scheme: light)');

// ---- theme ----
function applyTheme(pref) {
  pref = pref === 'light' || pref === 'dark' ? pref : 'auto';
  const root = document.documentElement;
  root.setAttribute('data-ss-theme-pref', pref);
  root.setAttribute('data-ss-theme', pref === 'auto' ? (lightMq.matches ? 'light' : 'dark') : pref);
  document.querySelectorAll('#themeSeg [data-theme]').forEach((b) => b.setAttribute('aria-checked', String(b.getAttribute('data-theme') === pref)));
}
lightMq.addEventListener('change', () => applyTheme(document.documentElement.getAttribute('data-ss-theme-pref')));

// ---- views ----
function showSettings(open, keyboard) {
  $('mainView').hidden = !!open;
  $('settingsView').hidden = !open;
  $('views').classList.toggle('show-settings', !!open);
  $('settingsView').setAttribute('aria-hidden', String(!open));
  $('mainView').setAttribute('aria-hidden', String(open));
  // Keep the hidden view out of the tab order.
  $('mainView').inert = open;
  $('settingsView').inert = !open;
  // Move focus only for keyboard users; after a mouse click, focus the target without a visible ring.
  const target = open ? $('backBtn') : $('openSettings');
  $('backBtn').classList.toggle('no-ring', !keyboard);
  $('openSettings').classList.toggle('no-ring', !keyboard);
  if (keyboard) target.focus();
  else if (open) target.focus({ preventScroll: true });
  else if (document.activeElement === $('backBtn')) $('q').focus();
}
let keyboardMode = false;
document.addEventListener('keydown', (e) => { if (e.key === 'Tab' || e.key === 'Enter' || e.key === ' ') keyboardMode = true; }, true);
document.addEventListener('pointerdown', () => { keyboardMode = false; $('backBtn').classList.add('no-ring'); $('openSettings').classList.add('no-ring'); }, true);

// ---- status (never shows the backend URL) ----
async function refreshStatus() {
  const dot = $('status'); const txt = $('statusText');
  dot.className = 'dot'; txt.className = 'statusline'; txt.textContent = 'Checking…';
  dot.setAttribute('aria-label', 'Checking connection');
  const slow = setTimeout(() => { txt.textContent = WAKING; txt.className = 'statusline wait'; dot.className = 'dot wait'; }, 5000);
  const s = await send({ type: 'ss-status' });
  clearTimeout(slow);
  if (s && s.connected) {
    dot.className = 'dot ok';
    txt.textContent = 'Connected' + (typeof s.handles === 'number' ? ' · ' + s.handles + ' tracked traders' : '');
    dot.setAttribute('aria-label', 'Connected');
  } else {
    dot.className = 'dot bad'; txt.className = 'statusline bad';
    txt.textContent = s && s.code === 'BACKEND_TIMEOUT' ? "Can't reach server (timed out)" : "Can't reach server";
    dot.setAttribute('aria-label', "Can't reach server");
  }
}

// ---- lookup ----
function markResult() { document.body.classList.toggle('has-result', !!$('result').childElementCount); }

async function lookup(q) {
  const SS = window.StatSight;
  const parsed = SS.parseQuery(q);
  if (!parsed) return;
  const out = $('result');
  const plain = SS.isPlainQuery(q);
  out.innerHTML = SS.renderLoading(plain ? parsed.key : parsed.kind === 'ticker' ? '$' + parsed.key : '@' + parsed.key);
  markResult();
  // Plain words: trader first, then coin name / ticker (shared lookupQuery).
  const doneWaiting = SS.watchSlowLoad(out);
  const res = await SS.lookupQuery(q, (path) => send({ type: 'ss-fetch', path }));
  doneWaiting();
  if (res && res.ok) { out.innerHTML = SS.render(res.kind, res.data); SS.wireImages(out); SS.wireExpand(out); }
  else out.innerHTML = SS.renderError((res && res.error) || 'Lookup failed');
  markResult();
}

document.addEventListener('DOMContentLoaded', async () => {
  const s = await chrome.storage.sync.get(SYNC_DEFAULTS);
  $('badges').checked = !!s.badges; $('tickers').checked = !!s.tickers;
  applyTheme(s.theme);
  const version = 'v' + chrome.runtime.getManifest().version;
  document.querySelectorAll('.ver').forEach((el) => { el.textContent = version; });
  showSettings(false);

  $('openSettings').addEventListener('click', (e) => showSettings(true, e.detail === 0 || keyboardMode));
  $('backBtn').addEventListener('click', (e) => showSettings(false, e.detail === 0 || keyboardMode));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('settingsView').hidden) showSettings(false, true); });

  $('badges').addEventListener('change', (e) => chrome.storage.sync.set({ badges: e.target.checked }));
  $('tickers').addEventListener('change', (e) => chrome.storage.sync.set({ tickers: e.target.checked }));
  $('themeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme]');
    if (!b) return;
    const pref = b.getAttribute('data-theme');
    applyTheme(pref);
    chrome.storage.sync.set({ theme: pref });
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes.theme) applyTheme(changes.theme.newValue);
  });

  $('lookup').addEventListener('submit', (e) => { e.preventDefault(); lookup($('q').value); });
  document.querySelectorAll('.chip[data-q]').forEach((c) => c.addEventListener('click', () => { $('q').value = c.getAttribute('data-q'); lookup($('q').value); }));
  $('result').addEventListener('click', (e) => {
    const el = e.target.closest('[data-ss-kind]');
    if (!el) return;
    const q = (el.getAttribute('data-ss-kind') === 'ticker' ? '$' : '@') + el.getAttribute('data-ss-key');
    $('q').value = q; lookup(q);
  });
  refreshStatus();
  $('q').focus();
});
