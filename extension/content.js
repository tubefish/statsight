// StatSight content script for x.com / twitter.com
(function () {
  'use strict';
  const SS = window.StatSight;
  if (!SS || window.__statsightLoaded) return;
  window.__statsightLoaded = true;

  const DEFAULTS = { backend: 'https://statsight-nrh8.onrender.com', badges: true, tickers: true, theme: 'auto' };
  const lightMq = window.matchMedia('(prefers-color-scheme: light)');
  const HANDLES_TTL = 15 * 60 * 1000;
  const HANDLE_TEXT = /^@([A-Za-z0-9_]{1,15})$/;
  const CASHTAG_TEXT = /^\$([A-Za-z][A-Za-z0-9._]{0,11})$/;
  let settings = { ...DEFAULTS };
  let handles = null; // { lowercased handle: badge meta }

  const api = (path) => new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage({ type: 'ss-fetch', path }, (res) => {
        if (chrome.runtime.lastError) return reject(new Error('Extension reloaded — refresh this tab'));
        if (!res || !res.ok) return reject(new Error((res && res.error) || 'Lookup failed'));
        resolve(res.data);
      });
    } catch (e) { reject(new Error('Extension reloaded — refresh this tab')); }
  });

  async function loadHandles() {
    // The background worker owns caching (and the API key); the content script never touches either.
    try {
      const data = await api('/api/handles');
      handles = data.handles || {};
    } catch (e) {
      console.debug('[StatSight] handle index unavailable:', e.message);
    }
  }

  const BADGE_LABEL = 'Check Trader Stats';

  function makeBadge(handle, meta) {
    const b = document.createElement('span');
    b.className = 'ss-badge ss-tier-' + (meta.tier || 'tracked');
    b.setAttribute('data-ss-kind', 'trader');
    b.setAttribute('data-ss-key', handle);
    b.setAttribute('aria-label', 'StatSight: tracked trader' + (typeof meta.winRate30d === 'number' ? ', 30-day win rate ' + Math.round(meta.winRate30d) + '%' : ''));
    const label = document.createElement('span');
    label.className = 'ss-badge-label';
    label.textContent = BADGE_LABEL;
    b.appendChild(label);
    b.setAttribute('role', 'button');
    // no title attribute: the native tooltip covered our card
    return b;
  }

  // Process one anchor: tracked @handle links get a badge, cashtag links get hover data.
  function processAnchor(a) {
    if (a.hasAttribute('data-ss-done')) return;
    if (a.closest('.ss-pop')) return; // never decorate links inside our own card
    const text = (a.textContent || '').trim();
    let m = text.match(HANDLE_TEXT);
    if (m) {
      const href = (a.getAttribute('href') || '').toLowerCase();
      const h = m[1].toLowerCase();
      if (href !== '/' + h && !href.endsWith('/' + h)) return;
      if (!handles) return; // try again after the index loads
      a.setAttribute('data-ss-done', '1');
      const meta = handles[h];
      if (!meta) return;
      const host = a.parentElement;
      if (host && host.querySelector(':scope > .ss-badge')) return;
      a.insertAdjacentElement('afterend', makeBadge(m[1], meta));
      return;
    }
    m = text.match(CASHTAG_TEXT);
    if (m && /[?&]q=(%24|\$)/i.test(a.getAttribute('href') || '')) {
      a.setAttribute('data-ss-done', '1');
      a.classList.add('ss-cashtag');
      a.setAttribute('data-ss-kind', 'ticker');
      a.setAttribute('data-ss-key', m[1].toUpperCase());
    }
  }

  function scan(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.tagName === 'A') processAnchor(root);
    const list = root.querySelectorAll('a[href]:not([data-ss-done])');
    for (let i = 0; i < list.length; i++) processAnchor(list[i]);
  }

  // Batch DOM mutations: X's virtualised timeline adds nodes constantly while scrolling.
  const pending = new Set(); let scheduled = false;
  const flush = () => {
    scheduled = false;
    const roots = [...pending]; pending.clear();
    for (const r of roots) if (r.isConnected) scan(r);
  };
  const schedule = () => {
    if (scheduled) return; scheduled = true;
    (window.requestIdleCallback || ((cb) => setTimeout(cb, 50)))(flush, { timeout: 200 });
  };
  const observer = new MutationObserver((mutations) => {
    for (const mu of mutations) for (const n of mu.addedNodes) if (n.nodeType === 1 && !(n.classList && (n.classList.contains('ss-badge') || n.classList.contains('ss-pop')))) pending.add(n);
    if (pending.size) schedule();
  });

  function applySettings() {
    document.documentElement.classList.toggle('ss-off', !settings.badges);
    applyTheme();
  }

  // Theme (Auto / Light / Dark, set in the popup settings) for the cards and tier legend. The badge is not themed.
  function applyTheme() {
    const pref = settings.theme === 'light' || settings.theme === 'dark' ? settings.theme : 'auto';
    document.documentElement.setAttribute('data-ss-theme', pref === 'auto' ? (lightMq.matches ? 'light' : 'dark') : pref);
  }
  lightMq.addEventListener('change', () => applyTheme());

  SS.installHover({
    load: async (kind, key) => api(kind === 'ticker' ? '/api/ticker/' + encodeURIComponent(key) : '/api/trader/' + encodeURIComponent(key)),
    isEnabled: (kind) => (kind === 'ticker' ? settings.tickers : settings.badges),
  });

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'sync') return;
    for (const k of Object.keys(changes)) settings[k] = changes[k].newValue;
    applySettings();
    // configRev is bumped by the popup whenever the backend URL changes
    if (changes.configRev || changes.backend) {
      handles = null;
      await loadHandles();
      document.querySelectorAll('a[data-ss-done]').forEach((a) => a.removeAttribute('data-ss-done'));
      scan(document.body);
    }
  });

  (async function init() {
    settings = { ...DEFAULTS, ...(await chrome.storage.sync.get(DEFAULTS)) };
    applySettings();
    observer.observe(document.body, { childList: true, subtree: true });
    await loadHandles();
    document.querySelectorAll('a[data-ss-done]').forEach((a) => { if (!a.hasAttribute('data-ss-kind')) a.removeAttribute('data-ss-done'); });
    scan(document.body);
    setInterval(() => loadHandles(), HANDLES_TTL);
  })();
})();
