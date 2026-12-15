/* StatSight shared card renderer + hover controller.
 * Used verbatim by the Chrome extension (content script + popup) and the web sandbox (served at /statsight-card.js). */
(function (global) {
  'use strict';
  if (global.StatSight) return;

  const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '')) ? esc(u) : '');
  const num = (n, d = 1) => (typeof n === 'number' && isFinite(n) ? n.toFixed(d) : '–');
  const pct = (n, d = 1) => (typeof n === 'number' && isFinite(n) ? (n > 0 ? '+' : '') + n.toFixed(d) + '%' : '–');
  const cls = (n) => (typeof n === 'number' ? (n > 0 ? 'ss-up' : n < 0 ? 'ss-down' : '') : '');
  const compact = (n) => { if (typeof n !== 'number') return ''; if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M'; if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K'; return String(n); };
  const price = (n) => { if (typeof n !== 'number') return '–'; const a = Math.abs(n); return a >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : a >= 1 ? n.toFixed(2) : n.toPrecision(3); };
  function ago(iso) {
    const t = new Date(iso).getTime(); if (!t) return '';
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + 'm';
    if (s < 86400) return Math.round(s / 3600) + 'h';
    if (s < 86400 * 60) return Math.round(s / 86400) + 'd';
    return Math.round(s / (86400 * 30)) + 'mo';
  }
  const dirChip = (d) => '<span class="ss-dir ss-dir-' + esc(d) + '">' + (d === 'long' ? 'LONG' : d === 'short' ? 'SHORT' : esc(String(d || '').toUpperCase())) + '</span>';
  const sym = (a) => (a && a.symbol ? '<span class="ss-sym" data-ss-kind="ticker" data-ss-key="' + esc(a.symbol) + '">$' + esc(a.symbol) + '</span>' : '<span class="ss-sym">?</span>');
  const avatar = (url, name, size) => '<span class="ss-avatar' + (size ? ' ss-avatar-' + size : '') + '" data-initial="' + esc((name || '?').trim().charAt(0).toUpperCase()) + '">' + (url ? '<img src="' + safeUrl(url) + '" alt="" referrerpolicy="no-referrer">' : '') + '</span>';
  const TIER = { elite: 'Elite', proven: 'Proven', active: 'Active', tracked: 'Tracked' };
  // Tier rules mirror tierFor() in statsight-core.js. The position count is the tracked-position count
  // (/traders/activity), not only 30-day scored calls; the win rate is the 30-day win rate.
  const TIER_RULES = [
    ['elite', '60%+ win rate (30D) with 10+ tracked positions'],
    ['proven', '50%+ win rate (30D) with 10+ tracked positions'],
    ['active', '3+ tracked positions, but not Elite or Proven'],
    ['tracked', 'Fewer than 3 tracked positions'],
  ];
  const TIER_HELP = Object.fromEntries(TIER_RULES.map(([k, v]) => [k, TIER[k] + ': ' + v]));
  // The header chip opens the tier legend popup on hover or click (wired by installTierLegend).
  const tierChip = (t) => (t ? '<span class="ss-tier ss-tier-' + esc(t) + ' ss-tier-legend-chip" data-ss-tier="' + esc(t) + '" role="button" tabindex="0" aria-label="' + esc(TIER_HELP[t] || t) + '. Show what the tiers mean">' + esc(TIER[t] || t) + '</span>' : '');
  function legendHtml(current) {
    return '<div class="ss-tierlegend-h">StatSight tiers</div>' + TIER_RULES.map(([k, v]) =>
      '<div class="ss-tierlegend-row' + (k === current ? ' ss-tierlegend-cur' : '') + '"><span class="ss-tier ss-tier-' + k + '">' + TIER[k] + '</span><span>' + esc(v) +
      (k === current ? ' <span class="ss-tierlegend-now">· this trader</span>' : '') + '</span></div>').join('');
  }
  /** Tier legend popup for the tier chip inside cards (hover, click/tap, keyboard). Custom popup, no native tooltip. */
  function installTierLegend(doc) {
    doc = doc || document;
    if (doc.__ssTierLegend) return;
    doc.__ssTierLegend = true;
    const win = doc.defaultView || window;
    let box = null; let chip = null; let pinned = false; let hideTimer = 0; let showTimer = 0;
    const isShown = () => !!(box && box.classList.contains('ss-tierlegend-open'));
    function legendBox() {
      if (box && box.isConnected) return box;
      box = doc.createElement('div'); box.className = 'ss-tierlegend'; box.setAttribute('role', 'tooltip');
      box.addEventListener('mouseenter', () => clearTimeout(hideTimer));
      box.addEventListener('mouseleave', () => { if (!pinned) scheduleHide(); });
      box.addEventListener('click', (e) => e.stopPropagation());
      (doc.body || doc.documentElement).appendChild(box);
      return box;
    }
    function placeLegend() {
      if (!chip || !chip.isConnected) return hide();
      const r = chip.getBoundingClientRect(); const b = legendBox(); const m = 8;
      const w = b.offsetWidth; const h = b.offsetHeight;
      // Prefer the trader card's bounds so the popup stays within the card; fall back to the viewport.
      const host = chip.closest('.ss-pop') || chip.closest('.ss-card');
      const hr = host ? host.getBoundingClientRect() : { left: 0, right: win.innerWidth, top: 0, bottom: win.innerHeight };
      const minL = Math.max(m, hr.left + 6); const maxR = Math.min(win.innerWidth - m, hr.right - 6);
      let left = r.left;
      if (left + w > maxR) left = maxR - w;
      left = Math.max(minL, left);
      let top = r.bottom + 6;
      const maxB = Math.min(win.innerHeight - m, hr.bottom - 6);
      if (top + h > maxB && r.top - 6 - h >= Math.max(m, hr.top + 6)) top = r.top - 6 - h;
      top = Math.max(m, Math.min(top, win.innerHeight - h - m));
      b.style.left = Math.round(left) + 'px'; b.style.top = Math.round(top) + 'px';
    }
    function show(el) {
      clearTimeout(hideTimer);
      chip = el;
      const b = legendBox();
      b.innerHTML = legendHtml(el.getAttribute('data-ss-tier'));
      b.classList.add('ss-tierlegend-open');
      placeLegend();
    }
    function hide() { clearTimeout(hideTimer); clearTimeout(showTimer); pinned = false; chip = null; if (box) box.classList.remove('ss-tierlegend-open'); }
    function scheduleHide() { clearTimeout(hideTimer); hideTimer = setTimeout(() => { if (!pinned) hide(); }, 220); }
    const chipOf = (e) => (e.target && e.target.closest ? e.target.closest('.ss-tier-legend-chip') : null);
    doc.addEventListener('mouseover', (e) => {
      const c = chipOf(e);
      if (c) {
        clearTimeout(hideTimer);
        if (chip === c && isShown()) return;
        if (pinned) return; // a clicked legend stays until dismissed
        clearTimeout(showTimer);
        showTimer = setTimeout(() => { if (c.isConnected) show(c); }, 150);
        return;
      }
      if (box && e.target && box.contains(e.target)) clearTimeout(hideTimer);
    }, true);
    doc.addEventListener('mouseout', (e) => {
      const c = chipOf(e);
      const fromLegend = box && e.target && box.contains(e.target);
      if (!c && !fromLegend) return;
      const to = e.relatedTarget;
      if (to && ((c && c.contains(to)) || (box && box.contains(to)) || (to.closest && to.closest('.ss-tier-legend-chip')))) return;
      clearTimeout(showTimer);
      if (!pinned) scheduleHide();
    }, true);
    doc.addEventListener('click', (e) => {
      const c = chipOf(e);
      if (c) {
        e.preventDefault(); e.stopPropagation();
        if (isShown() && chip === c && pinned) { hide(); return; }
        show(c); pinned = true;
        return;
      }
      if (isShown() && !(box && e.target && box.contains(e.target))) hide();
    }, true);
    doc.addEventListener('keydown', (e) => {
      const c = chipOf(e);
      if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); if (isShown() && chip === c && pinned) hide(); else { show(c); pinned = true; } return; }
      if (e.key === 'Escape' && isShown()) hide();
    }, true);
    // Card closed or re-rendered (chip removed), or the page scrolled: drop the legend.
    new MutationObserver(() => { if (isShown() && (!chip || !chip.isConnected)) hide(); }).observe(doc.documentElement, { childList: true, subtree: true });
    win.addEventListener('scroll', (e) => { if (isShown() && !(box && e.target && e.target.nodeType === 1 && box.contains(e.target))) hide(); }, { passive: true, capture: true });
    win.addEventListener('resize', () => { if (isShown()) placeLegend(); });
  }

  // Collapsible list: first N items visible, the rest hidden until "Show all (N)".
  function collapsible(items, shown, renderItem, label) {
    if (!items || !items.length) return '';
    const head = items.slice(0, shown).map(renderItem).join('');
    if (items.length <= shown) return head;
    const rest = items.slice(shown).map(renderItem).join('');
    const lab = label || 'Show all';
    return head + '<div class="ss-more" hidden>' + rest + '</div>' +
      '<button type="button" class="ss-more-btn" data-ss-more data-label="' + esc(lab) + '" data-total="' + items.length + '" aria-expanded="false">' + esc(lab) + ' (' + items.length + ')</button>';
  }
  let repositionHook = null;
  /** Wire "Show all / Show less" buttons inside a rendered card (safe to call repeatedly). */
  function wireExpand(rootEl) {
    if (!rootEl) return;
    rootEl.querySelectorAll('[data-ss-more]').forEach((btn) => {
      if (btn.__ssWired) return; btn.__ssWired = true;
      btn.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        const more = btn.previousElementSibling;
        if (!more || !more.classList.contains('ss-more')) return;
        const open = more.hidden;
        more.hidden = !open;
        btn.setAttribute('aria-expanded', String(open));
        btn.textContent = open ? 'Show less' : btn.getAttribute('data-label') + ' (' + btn.getAttribute('data-total') + ')';
        if (repositionHook) repositionHook();
      });
    });
  }
  const section = (title, body, extra) => (body ? '<div class="ss-sec"><div class="ss-sec-h">' + esc(title) + (extra ? '<span class="ss-sec-x">' + extra + '</span>' : '') + '</div>' + body + '</div>' : '');
  const footer = (fetchedAt, d) => {
    const link = d && d.links && d.links.page;
    const label = 'View full stats ↗';
    return '<div class="ss-foot"><span class="ss-logo-dot"></span> Live data · <a href="' + (safeUrl(link) || 'https://centaur.io') + '" target="_blank" rel="noopener">' + label + '</a><span class="ss-muted"> · ' + esc(ago(fetchedAt) || 'now') + ' ago</span><span class="ss-powered">Powered by Centaur</span></div>';
  };
  const traderRef = (t) => {
    if (!t) return '<span class="ss-muted">unknown</span>';
    const h = t.handle && t.platform !== 'TELEGRAM' ? '<span class="ss-handle" data-ss-kind="trader" data-ss-key="' + esc(t.handle) + '">@' + esc(t.handle) + '</span>' : '<span class="ss-handle">' + esc(t.name) + (t.platform === 'TELEGRAM' ? ' <span class="ss-muted">(TG)</span>' : '') + '</span>';
    return avatar(t.avatarUrl, t.name, 'xs') + h + (typeof t.winRate30d === 'number' ? '<span class="ss-muted"> ' + num(t.winRate30d, 0) + '% WR</span>' : '');
  };
  const thesisBlock = (th, opts = {}) => '<div class="ss-thesis ss-thesis-' + esc(th.side) + '">' +
    '<div class="ss-thesis-t">' + (opts.asset && th.asset ? sym(th.asset) + ' ' : '') + dirChip(th.side) + ' ' + esc(th.title) + '</div>' +
    (th.mustBeTrue ? '<div class="ss-cond"><b>Must be true:</b> ' + esc(th.mustBeTrue) + '</div>' : '') +
    (th.wrongIf ? '<div class="ss-cond ss-cond-wrong"><b>Wrong if:</b> ' + esc(th.wrongIf) + '</div>' : '') +
    '<div class="ss-thesis-m">' + esc(th.status || '') + ' · ' + esc(th.backers || 0) + ' backers' + (th.horizon ? ' · ' + esc(th.horizon) : '') +
    (opts.showBacked && th.backedByTrader ? ' · <span class="ss-ok">this trader backs it</span>' : '') + '</div></div>';

  function renderTrader(d) {
    const t = d.trader || {}; const s = d.stats; const w = s && s.windows ? s.windows['30D'] : null; const w7 = s && s.windows ? s.windows['7D'] : null;
    const bias = s && s.directionBias;
    let h = '<div class="ss-card ss-card-trader">';
    h += '<div class="ss-head">' + avatar(t.avatarUrl, t.displayName) + '<div class="ss-head-txt"><div class="ss-title">' + esc(t.name || t.displayName) + ' ' + tierChip(t.tier) + '</div>' +
      '<div class="ss-sub">' + (t.handle ? (t.profileUrl ? '<a href="' + safeUrl(t.profileUrl) + '" target="_blank" rel="noopener">@' + esc(t.handle) + '</a>' : '@' + esc(t.handle)) : '') +
      (t.audience ? ' · ' + compact(t.audience) + ' followers' : '') + ' · Trader #' + esc(t.id) + '</div></div></div>';
    h += '<div class="ss-stats">' +
      stat('Win rate (30D)', w ? num(w.winRate, 0) + '%' : '–', w && w.winRate >= 55 ? 'ss-up' : w && w.winRate < 45 ? 'ss-down' : '') +
      stat('Avg return (30D)', w ? pct(w.avgReturn) : '–', w ? cls(w.avgReturn) : '') +
      stat('Avg return (7D)', w7 ? pct(w7.avgReturn) : '–', w7 ? cls(w7.avgReturn) : '') +
      stat('Calls scored', w ? compact(w.positions) : '–') + '</div>';
    if (bias) h += '<div class="ss-bar"><span class="ss-bar-l" style="width:' + num(bias.longPercentage, 0) + '%"></span></div><div class="ss-bar-cap"><span>' + num(bias.longPercentage, 0) + '% long</span><span>' + num(bias.shortPercentage, 0) + '% short</span></div>';
    const ps = d.positionSummary || {};
    const posItem = (p) => '<div class="ss-row">' + sym(p.asset) + dirChip(p.direction) + '<span class="ss-muted">' + esc(ago(p.openAt)) + ' · @ ' + price(p.openPrice) + '</span><span class="ss-right ' + cls(p.returnPct) + '">' + pct(p.returnPct) + '</span></div>';
    const pos = collapsible(d.positions || [], 5, posItem, 'Show all');
    h += section('Open positions', pos, ps.open ? ps.open + ' open · ' + ps.long + 'L/' + ps.short + 'S · avg ' + '<span class="' + cls(ps.avgOpenReturnPct) + '">' + pct(ps.avgOpenReturnPct) + '</span>' : '');
    const callItem = (c) => '<div class="ss-call"><div class="ss-row">' + '<span class="ss-kind">' + esc(c.kind === 'view' ? 'VIEW' : String(c.type || '').toUpperCase()) + '</span>' + dirChip(c.direction) + sym(c.asset) +
      (c.flags && c.flags.assumed ? '<span class="ss-flag" title="Inferred trade action">inferred</span>' : '') + (c.flags && c.flags.retrospective ? '<span class="ss-flag" title="Reported after the fact">late</span>' : '') +
      '<span class="ss-right ss-muted">' + esc(ago(c.at)) + (c.receipt && c.receipt.url ? ' · <a href="' + safeUrl(c.receipt.url) + '" target="_blank" rel="noopener">receipt ↗</a>' : '') + '</span></div>' +
      (c.receipt && c.receipt.text ? '<div class="ss-quote">“' + esc(c.receipt.text.length > 150 ? c.receipt.text.slice(0, 150) + '…' : c.receipt.text) + '”</div>' : '') + '</div>';
    const calls = collapsible(d.calls || [], 5, callItem, 'Show all');
    h += section('Latest calls · with receipts', calls);
    h += section('Theses on their book', (d.theses || []).slice(0, 2).map((th) => thesisBlock(th, { asset: true, showBacked: true })).join(''));
    const tr = d.trust;
    if (tr) h += section('Data quality', '<div class="ss-trust"><span><b>' + tr.direct + '</b> explicit</span><span><b>' + tr.inferred + '</b> inferred</span><span><b>' + tr.lateReported + '</b> late</span><span><b>' + tr.receiptsLinked + '/' + tr.callsShown + '</b> receipts</span>' + (tr.scoringCoverage30d !== null ? '<span><b>' + Math.round(tr.scoringCoverage30d * 100) + '%</b> priced</span>' : '') + '</div>', esc(tr.label));
    return h + footer(d.fetchedAt, d) + '</div>';
  }

  function renderTicker(d) {
    const a = d.asset || {}; const p = d.positioning || {}; const s = d.signals || {};
    let h = '<div class="ss-card ss-card-ticker">';
    h += '<div class="ss-head">' + avatar(a.logoUrl, a.symbol) + '<div class="ss-head-txt"><div class="ss-title">$' + esc(a.symbol) + ' <span class="ss-muted">' + esc(a.name) + '</span></div><div class="ss-sub">' + esc(a.assetClass || '') + (a.currentPrice !== null && a.currentPrice !== undefined ? ' · ' + price(a.currentPrice) + ' ' + esc(a.quote || '') : '') + '</div></div></div>';
    const on = p.openNow;
    if (on) h += '<div class="ss-sec"><div class="ss-sec-h">Tracked traders positioned now<span class="ss-sec-x">' + esc(on.holders) + ' holders</span></div><div class="ss-bar"><span class="ss-bar-l" style="width:' + num(on.longPct, 0) + '%"></span></div><div class="ss-bar-cap"><span>' + on.long + ' long · ' + num(on.longPct, 0) + '%</span><span>' + on.short + ' short · ' + num(on.shortPct, 0) + '%</span></div>' + (p.allTime ? '<div class="ss-muted ss-small">All-time calls: ' + num(p.allTime.longPct, 0) + '% long (' + compact(p.allTime.long + p.allTime.short) + ' positions)</div>' : '') + '</div>';
    const chips = [];
    if (s.smartMoneyVsCrowd) { const sm = s.smartMoneyVsCrowd; chips.push('<div class="ss-sig ss-sig-hot"><b>Smart money vs crowd</b> smart ' + dirChip(sm.smart && sm.smart.direction) + ' crowd ' + dirChip(sm.crowd && sm.crowd.direction) + ' <span class="ss-muted">gap ' + num(sm.gap, 1) + '</span></div>'); }
    if (s.leadersConfluence) chips.push('<div class="ss-sig"><b>Leaders\' book</b> ' + s.leadersConfluence.leaders + ' top traders ' + dirChip(s.leadersConfluence.direction) + '</div>');
    if (s.specialistIdea) chips.push('<div class="ss-sig"><b>Specialist idea</b> ' + dirChip(s.specialistIdea.direction) + ' ' + (s.specialistIdea.who || []).map((x) => x.trader ? esc(x.trader.handle ? '@' + x.trader.handle : x.trader.name) + ' ' + num(x.winRate, 0) + '%' : '').join(', ') + '</div>');
    if (s.trending) chips.push('<div class="ss-sig"><b>Trending</b> ' + dirChip(s.trending.direction) + ' ' + s.trending.traders + ' traders · ' + (s.trending.delta7d >= 0 ? '+' : '') + s.trending.delta7d + ' net this week</div>');
    if (s.crowdFade) chips.push('<div class="ss-sig ss-sig-warn"><b>Crowd fade</b> crowd is ' + dirChip(s.crowdFade.crowdDirection) + ' → fade ' + dirChip(s.crowdFade.fadeDirection) + '</div>');
    if (s.earlyOpportunity) chips.push('<div class="ss-sig"><b>Early opportunity</b> ' + dirChip(s.earlyOpportunity.direction) + ' ' + s.earlyOpportunity.traders + ' early traders · moved ' + pct(s.earlyOpportunity.movementPct, 0) + '</div>');
    h += section('Market signals', chips.length ? chips.join('') : '<div class="ss-muted ss-small">No active signal on this asset right now.</div>');
    const sideItem = (x) => '<div class="ss-row ss-row-t">' + traderRef(x.trader) + '<span class="ss-right ' + cls(x.openReturnPct) + '">' + pct(x.openReturnPct) + '</span></div>';
    const side = (list) => list && list.length ? collapsible(list, 4, sideItem, 'Show all') : '<div class="ss-muted ss-small">none</div>';
    h += section('Top bulls · long now', side(d.bulls), (d.bulls || []).length ? 'open return' : '');
    h += section('Top bears · short now', side(d.bears), (d.bears || []).length ? 'open return' : '');
    const th = d.theses || {};
    const ths = [...(th.bull || []).slice(0, 1), ...(th.bear || []).slice(0, 1)];
    h += section('Live theses', ths.map((x) => thesisBlock(x)).join(''), th.total ? th.total + ' live' : '');
    const rvItem = (v) => '<div class="ss-call"><div class="ss-row">' + traderRef(v.trader) + dirChip(v.direction) + '<span class="ss-right ss-muted">' + esc(ago(v.at)) + (v.receipt && v.receipt.url ? ' · <a href="' + safeUrl(v.receipt.url) + '" target="_blank" rel="noopener">receipt ↗</a>' : '') + '</span></div>' + (v.receipt && v.receipt.text ? '<div class="ss-quote">“' + esc(v.receipt.text.length > 130 ? v.receipt.text.slice(0, 130) + '…' : v.receipt.text) + '”</div>' : '') + '</div>';
    const rv = collapsible(d.recentViews || [], 3, rvItem, 'Show all');
    h += section('Latest calls · with receipts', rv);
    return h + footer(d.fetchedAt, d) + '</div>';
  }
  function stat(label, value, c) { return '<div class="ss-stat"><div class="ss-stat-v ' + (c || '') + '">' + value + '</div><div class="ss-stat-l">' + esc(label) + '</div></div>'; }
  const renderLoading = (label) => '<div class="ss-card ss-card-loading"><div class="ss-spinner"></div><div class="ss-muted">Loading stats for ' + esc(label) + '…</div></div>';
  // If a request is still pending after ~5s (e.g. the free-tier server is waking up), show a friendly note in the loading card.
  const SLOW_LOAD_MS = 5000;
  const SLOW_LOAD_MSG = 'Waking up the server, this can take ~30s…';
  function watchSlowLoad(root) {
    const t = setTimeout(() => {
      const el = root && root.querySelector && root.querySelector('.ss-card-loading .ss-muted');
      if (el && !el.querySelector('.ss-slow')) el.insertAdjacentHTML('beforeend', '<div class="ss-slow ss-small">' + SLOW_LOAD_MSG + '</div>');
    }, SLOW_LOAD_MS);
    return () => clearTimeout(t);
  }
  const renderError = (msg) => '<div class="ss-card ss-card-error"><div class="ss-title">StatSight</div><div class="ss-muted">' + esc(msg) + '</div></div>';
  const render = (kind, data) => (kind === 'ticker' ? renderTicker(data) : renderTrader(data));
  /** Remove avatars that fail to load (inline onerror is blocked by X's and MV3's CSP). */
  function wireImages(root) { if (root) root.querySelectorAll('.ss-avatar img').forEach((img) => { if (img.complete && img.naturalWidth === 0) img.remove(); else img.addEventListener('error', () => img.remove(), { once: true }); }); }

  /* ---------- hover controller (event delegation, one shared popover) ---------- */
  function installHover(opts) {
    const load = opts.load; // (kind, key) => Promise<data>
    const isEnabled = opts.isEnabled || (() => true);
    const cache = new Map(); const TTL = opts.ttlMs || 180000;
    let pop = null; let anchor = null; let openTimer = 0; let closeTimer = 0; let token = 0;
    let anchorKind = null; let anchorKey = null; let anchorRect = null; let pendingEl = null; let watchTimer = 0;
    const doc = opts.document || document;
    let ptr = { x: -1, y: -1, inside: false };
    let pinned = false; // opened by a click/tap: stays open until outside click, Escape, scroll or another hover
    doc.addEventListener('mousemove', (e) => { ptr = { x: e.clientX, y: e.clientY, inside: true }; }, { passive: true, capture: true });
    doc.documentElement.addEventListener('mouseleave', () => { ptr.inside = false; });
    const isOpen = () => !!(pop && pop.classList.contains('ss-pop-open'));
    const sameTarget = (el) => !!el && el.getAttribute('data-ss-kind') === anchorKind && String(el.getAttribute('data-ss-key') || '').toLowerCase() === String(anchorKey || '').toLowerCase();
    /** If X re-rendered the tweet, the hovered badge is a new node: find its replacement (same kind + key, nearest to where it was). */
    function reattach() {
      if (!anchor || anchor.isConnected) return !!anchor;
      let best = null; let bestD = Infinity;
      doc.querySelectorAll('[data-ss-kind="' + anchorKind + '"]').forEach((el) => {
        if (!sameTarget(el)) return;
        const r = el.getBoundingClientRect();
        const d = anchorRect ? Math.hypot(r.left - anchorRect.left, r.top - anchorRect.top) : 0;
        if (d < bestD) { bestD = d; best = el; }
      });
      if (best && bestD < 80) { anchor = best; return true; }
      return false;
    }
    const rectContains = (r, x, y, pad) => x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
    /** Is the pointer over the anchor, the card, or the small gap between them? */
    function pointerOverSafeArea() {
      if (!ptr.inside || ptr.x < 0) return false;
      const el = doc.elementFromPoint(ptr.x, ptr.y);
      if (el && pop && pop.contains(el)) return true;
      if (el && el.closest && el.closest('.ss-tierlegend')) return true; // the tier legend popup sits above the card
      const t = el && el.closest ? el.closest('[data-ss-kind]') : null;
      if (t && (t === anchor || sameTarget(t))) return true;
      if (pop && anchor) {
        // bridge the gap between anchor and card so crossing it never counts as leaving
        const a = anchor.getBoundingClientRect(); const c = pop.getBoundingClientRect();
        const top = Math.min(a.bottom, c.bottom); const bottom = Math.max(a.top, c.top);
        const left = Math.min(a.left, c.left); const right = Math.max(a.right, c.right);
        if (ptr.x >= left - 4 && ptr.x <= right + 4 && ptr.y >= top - 2 && ptr.y <= bottom + 2) return true;
        if (rectContains(a, ptr.x, ptr.y, 3)) return true;
      }
      return false;
    }

    function popover() {
      if (pop && pop.isConnected) return pop;
      pop = doc.createElement('div'); pop.className = 'ss-pop'; pop.setAttribute('role', 'dialog');
      pop.addEventListener('mouseenter', () => clearTimeout(closeTimer));
      pop.addEventListener('mouseleave', scheduleClose);
      (doc.body || doc.documentElement).appendChild(pop);
      return pop;
    }
    function place() {
      if (!pop || !anchor) return;
      if (!anchor.isConnected && !reattach()) { if (anchorRect) return; return; }
      anchorRect = anchor.getBoundingClientRect();
      const r = anchor.getBoundingClientRect(); const vw = global.innerWidth; const vh = global.innerHeight; const m = 10;
      const w = Math.min(380, vw - 2 * m); pop.style.width = w + 'px';
      // Open on the side with more room and never cover the anchor, so the pointer can travel onto the card.
      const below = vh - r.bottom - m - 6; const above = r.top - m - 6;
      const useBelow = below >= Math.min(pop.scrollHeight, 420) || below >= above;
      const room = Math.max(160, useBelow ? below : above);
      pop.style.maxHeight = room + 'px';
      const ph = Math.min(pop.scrollHeight, room);
      const top = useBelow ? r.bottom + 4 : Math.max(m, r.top - 4 - ph);
      // Horizontal: align with the anchor's left edge; near the right edge flip so the card's right edge lines up
      // with the anchor's right edge; clamp fully on-screen.
      let left = r.left;
      if (left + w > vw - m) left = r.right - w;
      left = Math.max(m, Math.min(left, vw - w - m));
      pop.style.top = top + 'px'; pop.style.left = left + 'px';
    }
    async function open(el) {
      const kind = el.getAttribute('data-ss-kind'); const key = el.getAttribute('data-ss-key');
      if (!kind || !key) return;
      anchor = el; anchorKind = kind; anchorKey = key; anchorRect = el.getBoundingClientRect(); pendingEl = null;
      pinned = false;
      const my = ++token; const p = popover();
      p.classList.add('ss-pop-open');
      repositionHook = () => place();
      startWatch();
      const ck = kind + ':' + key.toLowerCase(); const hit = cache.get(ck);
      if (hit && hit.data && Date.now() - hit.at < TTL) { p.innerHTML = render(kind, hit.data); wireImages(p); wireExpand(p); place(); return; }
      p.innerHTML = renderLoading(kind === 'ticker' ? '$' + key.toUpperCase() : '@' + key); place();
      const doneWaiting = watchSlowLoad(p);
      try {
        const pending = hit && hit.promise ? hit.promise : load(kind, key);
        cache.set(ck, { promise: pending, at: Date.now() });
        const data = await pending; cache.set(ck, { data, at: Date.now() });
        doneWaiting();
        if (my === token) { p.innerHTML = render(kind, data); wireImages(p); wireExpand(p); place(); }
      } catch (err) {
        doneWaiting();
        cache.delete(ck);
        if (my === token) { p.innerHTML = renderError(err && err.message ? err.message : 'Lookup failed'); place(); }
      }
    }
    // Close only if the pointer really left the badge/card area; otherwise check again shortly.
    function scheduleClose() { if (pinned) return; clearTimeout(openTimer); clearTimeout(closeTimer); closeTimer = setTimeout(maybeClose, 350); }
    function maybeClose() {
      if (!isOpen()) return close();
      reattach();
      if (pointerOverSafeArea()) { closeTimer = setTimeout(maybeClose, 300); return; }
      close();
    }
    function close() { pinned = false; token++; anchor = null; anchorKind = anchorKey = null; pendingEl = null; clearTimeout(watchTimer); watchTimer = 0; if (pop) { pop.classList.remove('ss-pop-open'); pop.innerHTML = ''; } }
    // Periodic check: survives X removing the hovered node (no mouseout fires then) and missed mouse events.
    function startWatch() {
      clearTimeout(watchTimer);
      const tick = () => {
        if (!isOpen()) { watchTimer = 0; return; }
        reattach();
        if (anchor && !anchor.isConnected && !(pop && pop.matches(':hover'))) { if (pinned) close(); else scheduleClose(); }
        else if (anchor && anchor.isConnected) { const r = anchor.getBoundingClientRect(); if (!anchorRect || r.top !== anchorRect.top || r.left !== anchorRect.left) place(); }
        watchTimer = setTimeout(tick, 400);
      };
      watchTimer = setTimeout(tick, 400);
    }
    doc.addEventListener('mouseover', (e) => {
      const el = e.target && e.target.closest ? e.target.closest('[data-ss-kind]') : null;
      if (!el || (pop && pop.contains(el))) return; // cards inside the popover open on hover only
      if (!isEnabled(el.getAttribute('data-ss-kind'))) return;
      clearTimeout(closeTimer);
      if (el === anchor || (isOpen() && sameTarget(el) && anchor && !anchor.isConnected && (anchor = el))) { reattach(); return; }
      clearTimeout(openTimer);
      pendingEl = el;
      openTimer = setTimeout(() => { if (pendingEl !== el) return; pendingEl = null; if (el.isConnected) open(el); }, isOpen() ? 120 : 300);
    }, true);
    doc.addEventListener('mouseout', (e) => {
      const el = e.target && e.target.closest ? e.target.closest('[data-ss-kind]') : null;
      if (!el) return;
      const to = e.relatedTarget;
      if (to && (el.contains(to) || (pop && pop.contains(to)) || (to.closest && to.closest('.ss-tierlegend')))) return;
      if (pendingEl === el) { clearTimeout(openTimer); pendingEl = null; }
      if (el === anchor || (pop && pop.contains(el))) scheduleClose();
    }, true);
    global.addEventListener('scroll', (e) => {
      if (pop && e.target && e.target.nodeType === 1 && (e.target === pop || pop.contains(e.target))) return; // scrolling inside the card
      if (pinned) { if (anchor && anchor.isConnected) place(); else close(); return; }
      if (anchor && !(pop && pop.matches(':hover'))) scheduleClose(); else place();
    }, { passive: true, capture: true });
    doc.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    // Click / tap on a badge opens (or toggles) the card and never navigates. Works for touch and trackpads.
    const badgeOf = (e) => {
      const el = e.target && e.target.closest ? e.target.closest('.ss-badge[data-ss-kind]') : null;
      return el && !(pop && pop.contains(el)) ? el : null;
    };
    for (const type of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick']) {
      doc.addEventListener(type, (e) => { const el = badgeOf(e); if (el && isEnabled(el.getAttribute('data-ss-kind'))) e.stopPropagation(); }, true);
    }
    doc.addEventListener('click', (e) => {
      const el = badgeOf(e);
      if (!el || !isEnabled(el.getAttribute('data-ss-kind'))) return;
      e.preventDefault(); e.stopPropagation();
      clearTimeout(openTimer); clearTimeout(closeTimer); pendingEl = null;
      if (isOpen() && pinned && (el === anchor || sameTarget(el))) { close(); return; }
      open(el);
      pinned = true;
    }, true);
    // A pinned card closes on a click/tap outside it (and outside its badge).
    doc.addEventListener('click', (e) => {
      if (!pinned || !isOpen()) return;
      const t = e.target;
      if (pop && t && pop.contains(t)) return;
      if (badgeOf(e)) return;
      close();
    }, false);
    return { close, open, clearCache: () => cache.clear() };
  }

  /** Parse "@handle" / "$TICKER" / "handle" query strings for lookup boxes. */
  function parseQuery(q) {
    const s = String(q || '').trim();
    if (!s) return null;
    if (s.startsWith('$')) return { kind: 'ticker', key: s.slice(1).toUpperCase() };
    if (s.startsWith('@')) return { kind: 'trader', key: s.slice(1) };
    const m = s.match(/(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})/i); if (m) return { kind: 'trader', key: m[1] };
    if (/^[A-Z0-9]{2,6}$/.test(s)) return { kind: 'ticker', key: s };
    return { kind: 'trader', key: s };
  }

  /** True for a bare query: no $ or @ prefix and not an x.com/twitter.com URL. Such a query may be a trader handle or a coin name. */
  const isPlainQuery = (q) => { const s = String(q || '').trim(); return !!s && !s.startsWith('$') && !s.startsWith('@') && !/(?:x|twitter)\.com\//i.test(s); };
  const isNotFound = (r) => !!r && !r.ok && (r.status === 404 || r.code === 'NOT_FOUND' || /not tracked|not covered|not found/i.test(r.error || ''));
  /**
   * Search-box lookup shared by the popup and the sandbox.
   * fetchPath(path) must resolve to { ok: true, data } or { ok: false, status, code, error }.
   * Explicit queries ($TICKER, @handle, profile URL) are looked up as parsed. A plain word is tried as a trader first;
   * if that is not found, it is retried as a ticker / coin name (e.g. "Solana", "bitcoin", "sol").
   * Returns { ok, kind, key, data } or { ok: false, error }.
   */
  async function lookupQuery(q, fetchPath) {
    const parsed = parseQuery(q);
    if (!parsed) return null;
    const path = (kind, key) => (kind === 'ticker' ? '/api/ticker/' : '/api/trader/') + encodeURIComponent(key);
    if (!isPlainQuery(q)) {
      const r = await fetchPath(path(parsed.kind, parsed.key));
      return r && r.ok ? { ok: true, kind: parsed.kind, key: parsed.key, data: r.data } : { ok: false, kind: parsed.kind, key: parsed.key, error: (r && r.error) || 'Lookup failed' };
    }
    const key = String(q).trim();
    const t = await fetchPath(path('trader', key));
    if (t && t.ok) return { ok: true, kind: 'trader', key, data: t.data };
    if (!isNotFound(t)) return { ok: false, kind: 'trader', key, error: (t && t.error) || 'Lookup failed' };
    const c = await fetchPath(path('ticker', key));
    if (c && c.ok) return { ok: true, kind: 'ticker', key, data: c.data };
    if (c && !isNotFound(c) && c.status !== 400 && c.code !== 'BAD_TICKER') return { ok: false, kind: 'ticker', key, error: c.error || 'Lookup failed' };
    return { ok: false, kind: null, key, error: "No tracked trader or coin matches '" + key + "'" };
  }

  if (typeof document !== 'undefined' && document.documentElement) installTierLegend(document);

  global.StatSight = { renderTrader, renderTicker, renderLoading, renderError, render, installHover, parseQuery, wireImages, wireExpand, installTierLegend, lookupQuery, isPlainQuery, watchSlowLoad, esc, ago };
})(typeof window !== 'undefined' ? window : globalThis);
