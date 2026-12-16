// StatSight web sandbox: renders a real X-style feed from live trader data with the same hover cards as the extension.
(function () {
  const SS = window.StatSight; const esc = SS.esc;
  const $ = (id) => document.getElementById(id);
  let tracked = {};
  const getJson = async (p) => { const r = await fetch(p); const b = await r.json().catch(() => ({})); if (!r.ok) throw new Error((b.error && b.error.message) || 'HTTP ' + r.status); return b; };
  const load = (kind, key) => getJson((kind === 'ticker' ? '/api/ticker/' : '/api/trader/') + encodeURIComponent(key));

  SS.installHover({ load });
  if ($('origin')) $('origin').textContent = location.origin; // element removed in v1.8.0 install text

  function badge(handle) {
    const m = tracked[handle.toLowerCase()];
    if (!m) return '';
    return '<span class="ss-badge ss-tier-' + esc(m.tier || 'tracked') + '" data-ss-kind="trader" data-ss-key="' + esc(handle) + '">' + 'Check Trader Stats' + '</span>';
  }
  // Same highlighting the extension applies on x.com: tracked @handles get badges, $TICKERs become hoverable.
  function linkify(text) {
    return esc(text)
      .replace(/(^|[^\w])@([A-Za-z0-9_]{1,15})\b/g, (all, pre, h) => pre + (tracked[h.toLowerCase()] ? '<a class="mention">@' + h + '</a>' + badge(h) : '<span class="mention">@' + h + '</span>'))
      .replace(/(^|[^\w$])\$([A-Za-z][A-Za-z0-9]{0,9})\b/g, (all, pre, t) => pre + '<a class="ss-cashtag cashtag" data-ss-kind="ticker" data-ss-key="' + t.toUpperCase() + '">$' + t + '</a>')
      .replace(/https?:\/\/t\.co\/\w+/g, (u) => '<span class="muted">' + u + '</span>');
  }
  function post(p) {
    const calls = (p.calls || []).filter((c) => c.symbol).map((c) => '<span class="call"><span class="ss-dir ss-dir-' + esc(c.direction) + '">' + esc(String(c.direction || '').toUpperCase()) + '</span> <a class="ss-cashtag" data-ss-kind="ticker" data-ss-key="' + esc(c.symbol) + '">$' + esc(c.symbol) + '</a></span>').join('');
    return '<article class="post">' +
      '<span class="ss-avatar">' + (p.avatarUrl ? '<img src="' + esc(p.avatarUrl) + '" alt="" referrerpolicy="no-referrer">' : '') + '</span>' +
      '<div class="post-b"><div class="post-h"><b>' + esc(p.name) + '</b> <a class="handle">@' + esc(p.handle) + '</a>' + badge(p.handle) +
      '<span class="muted"> · ' + esc(SS.ago(p.writtenAt)) + '</span>' + (p.url ? '<a class="src" href="' + esc(p.url) + '" target="_blank" rel="noopener">view on X ↗</a>' : '') + '</div>' +
      '<div class="post-t">' + linkify(p.text) + '</div>' + (calls ? '<div class="calls"><span class="muted">Parsed:</span> ' + calls + '</div>' : '') + '</div></article>';
  }
  let inspectSeq = 0;
  async function inspect(q) {
    const parsed = SS.parseQuery(q); if (!parsed) return;
    const seq = ++inspectSeq;
    const body = $('inspectBody'); body.className = '';
    const plain = SS.isPlainQuery(q);
    body.innerHTML = SS.renderLoading(plain ? parsed.key : parsed.kind === 'ticker' ? '$' + parsed.key : '@' + parsed.key);
    // Plain words: trader first, then coin name / ticker (shared lookupQuery).
    const res = await SS.lookupQuery(q, async (p) => { const r = await fetch(p); const b = await r.json().catch(() => ({})); return r.ok ? { ok: true, data: b } : { ok: false, status: r.status, code: b.error && b.error.code, error: (b.error && b.error.message) || 'HTTP ' + r.status }; });
    if (seq !== inspectSeq) return; // a newer click/search won
    if (res && res.ok) { body.innerHTML = SS.render(res.kind, res.data); SS.wireImages(body); SS.wireExpand(body); }
    else body.innerHTML = SS.renderError((res && res.error) || 'Lookup failed');
    if (window.innerWidth < 900) $('inspect').scrollIntoView({ behavior: 'smooth' });
  }

  $('search').addEventListener('submit', (e) => { e.preventDefault(); inspect($('q').value); });
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-ss-kind]');
    if (!el || el.closest('a[href]')) return;
    e.preventDefault();
    const q = (el.getAttribute('data-ss-kind') === 'ticker' ? '$' : '@') + el.getAttribute('data-ss-key');
    $('q').value = q; inspect(q);
  });

  (async function init() {
    try {
      const h = await getJson('/api/health');
      $('status').textContent = h.status === 'ok' ? '● live · data API connected' : '● data API degraded';
      $('status').className = 'pill ' + (h.status === 'ok' ? 'ok' : 'bad');
    } catch (e) { $('status').textContent = '● backend offline'; $('status').className = 'pill bad'; }
    try {
      const [hs, f] = await Promise.all([getJson('/api/handles'), getJson('/api/featured')]);
      tracked = hs.handles || {};
      $('handleCount').textContent = hs.count + ' indexed';
      $('posts').innerHTML = f.posts.length ? f.posts.map(post).join('') : '<p class="muted pad">No recent posts.</p>';
      SS.wireImages($('posts'));
      $('traders').innerHTML = f.traders.map((t) => '<a class="chip" data-ss-kind="trader" data-ss-key="' + esc(t.handle) + '">@' + esc(t.handle) + ' <span class="muted">' + Math.round(t.winRate30d) + '%</span></a>').join('');
      $('tickers').innerHTML = f.tickers.map((t) => '<a class="chip" data-ss-kind="ticker" data-ss-key="' + esc(t.symbol) + '"><span class="ss-dir ss-dir-' + esc(t.direction) + '">' + (t.direction === 'long' ? 'L' : 'S') + '</span> $' + esc(t.symbol) + ' <span class="muted">' + t.traders + '</span></a>').join('');
      const first = f.traders[0] && f.traders[0].handle; if (first && !$('q').value) inspect('@' + first);
    } catch (e) { $('posts').innerHTML = SS.renderError('Could not load live data: ' + e.message); }
  })();
})();
