// StatSight popup: backend status, quick lookup and display settings.
const SYNC_DEFAULTS = { backend: 'https://statsight-nrh8.onrender.com', badges: true, tickers: true };
const $ = (id) => document.getElementById(id);
const send = (msg) => new Promise((resolve) => chrome.runtime.sendMessage(msg, (res) => resolve(chrome.runtime.lastError ? { ok: false, error: 'Extension is restarting — try again.' } : res)));

function setMsg(text, kind) { const m = $('msg'); m.textContent = text || ''; m.className = 'msg' + (kind ? ' ' + kind : ''); }
const bumpRev = () => chrome.storage.sync.set({ configRev: Date.now() }); // tells open X tabs to reload their handle index

async function refreshStatus() {
  const dot = $('status'); const txt = $('statusText');
  dot.className = 'dot'; txt.className = 'statusline'; txt.textContent = 'Checking…';
  const slow = setTimeout(() => { txt.textContent = 'Waking up the server, this can take ~30s…'; }, 5000);
  const s = await send({ type: 'ss-status' });
  clearTimeout(slow);
  dot.className = 'dot ' + (s && s.connected ? 'ok' : 'bad');
  txt.textContent = (s && s.message) || 'Unknown status';
  if (!(s && s.connected)) txt.className = 'statusline bad';
  dot.title = s && s.connected ? 'connected' : 'not connected';
}

async function lookup(q) {
  const SS = window.StatSight;
  const parsed = SS.parseQuery(q);
  if (!parsed) return;
  const out = $('result');
  const plain = SS.isPlainQuery(q);
  out.innerHTML = SS.renderLoading(plain ? parsed.key : parsed.kind === 'ticker' ? '$' + parsed.key : '@' + parsed.key);
  // Plain words: trader first, then coin name / ticker (shared lookupQuery).
  const doneWaiting = SS.watchSlowLoad(out);
  const res = await SS.lookupQuery(q, (path) => send({ type: 'ss-fetch', path }));
  doneWaiting();
  if (res && res.ok) { out.innerHTML = SS.render(res.kind, res.data); SS.wireImages(out); SS.wireExpand(out); }
  else out.innerHTML = SS.renderError((res && res.error) || 'Lookup failed');
}

document.addEventListener('DOMContentLoaded', async () => {
  const s = await chrome.storage.sync.get(SYNC_DEFAULTS);
  $('backend').value = s.backend; $('badges').checked = !!s.badges; $('tickers').checked = !!s.tickers;

  $('badges').addEventListener('change', (e) => chrome.storage.sync.set({ badges: e.target.checked }));
  $('tickers').addEventListener('change', (e) => chrome.storage.sync.set({ tickers: e.target.checked }));

  $('saveBackend').addEventListener('click', async () => {
    let v = $('backend').value.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
    $('backend').value = v;
    await chrome.storage.sync.set({ backend: v }); await bumpRev();
    setMsg('Backend URL saved.', 'ok'); refreshStatus();
  });

  $('lookup').addEventListener('submit', (e) => { e.preventDefault(); lookup($('q').value); });
  $('result').addEventListener('click', (e) => {
    const el = e.target.closest('[data-ss-kind]');
    if (!el) return;
    const q = (el.getAttribute('data-ss-kind') === 'ticker' ? '$' : '@') + el.getAttribute('data-ss-key');
    $('q').value = q; lookup(q);
  });
  refreshStatus();
  $('q').focus();
});
