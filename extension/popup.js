// StatSight popup: data-source mode, key management, status and quick lookup.
// Secrets: the API key is written to chrome.storage.local only (never sync), is never read back into the UI
// and is never logged.
const SYNC_DEFAULTS = { backend: 'http://localhost:3000', badges: true, tickers: true };
const $ = (id) => document.getElementById(id);
const send = (msg) => new Promise((resolve) => chrome.runtime.sendMessage(msg, (res) => resolve(chrome.runtime.lastError ? { ok: false, error: 'Extension is restarting — try again.' } : res)));
let mode = 'hosted';
let hasKey = false;

function setMsg(text, kind) { const m = $('msg'); m.textContent = text || ''; m.className = 'msg' + (kind ? ' ' + kind : ''); }
const bumpRev = () => chrome.storage.sync.set({ configRev: Date.now() }); // tells open X tabs to reload their handle index

function paintMode() {
  document.querySelectorAll('input[name=mode]').forEach((r) => { r.checked = r.value === mode; r.closest('label').classList.toggle('on', r.checked); });
  $('hostedBox').classList.toggle('on', mode === 'hosted');
  $('directBox').classList.toggle('on', mode === 'direct');
  $('keyState').textContent = hasKey ? '✓ A key is saved on this device.' : 'No key saved yet.';
  $('clearKey').disabled = !hasKey;
}

async function refreshStatus() {
  const dot = $('status'); const txt = $('statusText');
  dot.className = 'dot'; txt.className = 'statusline'; txt.textContent = 'Checking…';
  const s = await send({ type: 'ss-status' });
  const label = (s && s.mode === 'direct') ? 'Direct (own key)' : 'Hosted';
  dot.className = 'dot ' + (s && s.connected ? 'ok' : 'bad');
  txt.textContent = (s && s.message) || 'Unknown status';
  if (!(s && s.connected)) txt.className = 'statusline bad';
  dot.title = label + ' · ' + (s && s.connected ? 'connected' : 'not connected');
}

async function lookup(q) {
  const SS = window.StatSight;
  const parsed = SS.parseQuery(q);
  if (!parsed) return;
  const out = $('result');
  const plain = SS.isPlainQuery(q);
  out.innerHTML = SS.renderLoading(plain ? parsed.key : parsed.kind === 'ticker' ? '$' + parsed.key : '@' + parsed.key);
  // Plain words: trader first, then coin name / ticker (shared lookupQuery).
  const res = await SS.lookupQuery(q, (path) => send({ type: 'ss-fetch', path }));
  if (res && res.ok) { out.innerHTML = SS.render(res.kind, res.data); SS.wireImages(out); SS.wireExpand(out); }
  else out.innerHTML = SS.renderError((res && res.error) || 'Lookup failed');
}

document.addEventListener('DOMContentLoaded', async () => {
  const [s, l] = await Promise.all([chrome.storage.sync.get(SYNC_DEFAULTS), chrome.storage.local.get({ mode: 'hosted', apiKey: '' })]);
  mode = l.mode === 'direct' ? 'direct' : 'hosted'; hasKey = !!l.apiKey;
  $('backend').value = s.backend; $('badges').checked = !!s.badges; $('tickers').checked = !!s.tickers;
  paintMode();

  document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', async () => {
    mode = r.value; await chrome.storage.local.set({ mode }); await bumpRev(); paintMode(); setMsg(''); refreshStatus();
  }));
  $('badges').addEventListener('change', (e) => chrome.storage.sync.set({ badges: e.target.checked }));
  $('tickers').addEventListener('change', (e) => chrome.storage.sync.set({ tickers: e.target.checked }));

  $('saveBackend').addEventListener('click', async () => {
    let v = $('backend').value.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
    $('backend').value = v;
    await chrome.storage.sync.set({ backend: v }); await bumpRev();
    setMsg('Backend URL saved.', 'ok'); refreshStatus();
  });

  $('saveKey').addEventListener('click', async () => {
    const key = $('apiKey').value.trim();
    if (!key) return setMsg('Paste your API key first.', 'err');
    $('saveKey').disabled = true; setMsg('Checking the key…');
    const t = await send({ type: 'ss-test-key', key });
    $('saveKey').disabled = false;
    if (!t || !t.ok) return setMsg('Not saved — ' + ((t && t.error) || 'the key could not be verified.'), 'err');
    await chrome.storage.local.set({ apiKey: key, mode: 'direct' });
    $('apiKey').value = ''; hasKey = true; mode = 'direct';
    await bumpRev(); paintMode(); setMsg('Key verified and saved on this device. Direct mode is on.', 'ok'); refreshStatus();
  });
  $('testKey').addEventListener('click', async () => {
    const typed = $('apiKey').value.trim();
    if (!typed && !hasKey) return setMsg('Paste your API key first.', 'err');
    setMsg('Testing…');
    const r = typed ? await send({ type: 'ss-test-key', key: typed }) : await send({ type: 'ss-test-saved' });
    setMsg(r && r.ok ? r.message : (r && r.error) || 'Test failed.', r && r.ok ? 'ok' : 'err');
  });
  $('clearKey').addEventListener('click', async () => {
    await chrome.storage.local.remove('apiKey'); $('apiKey').value = ''; hasKey = false;
    await bumpRev(); paintMode(); setMsg('Key removed from this device.', 'ok'); refreshStatus();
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
