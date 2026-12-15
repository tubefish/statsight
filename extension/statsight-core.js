/* StatSight core — ONE shared module used by both the Node server (require) and the Chrome extension
 * service worker (importScripts). It contains the data API (v2) client (TTL cache, in-flight de-duplication,
 * friendly errors) and every hover-card payload builder, so hosted and direct (own API key) modes
 * produce identical cards.
 *
 *   const core = require('statsight-core');                 // or self.StatSightCore in the extension
 *   const client = core.createClient({ getKey: () => '<key>' });
 *   const ss = core.createStatSight(client);
 *   await ss.traderPayload('PeterSchiff');
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StatSightCore = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  // ---------- errors ----------
  class ApiError extends Error {
    constructor(status, code, message, requestId) { super(message); this.name = 'ApiError'; this.status = status; this.code = code; this.requestId = requestId; }
  }
  /** Failures the user must see (never swallowed by "soft" optional lookups). */
  const FATAL = new Set(['BAD_KEY', 'NO_API_KEY', 'RATE_LIMITED']);
  function soft(err) { if (err && FATAL.has(err.code)) throw err; return null; }

  function friendly(status, code, message) {
    if (status === 401 || status === 403) return ['BAD_KEY', 'The API rejected the API key (HTTP ' + status + '). Check that the key is correct and active at app.centaur.io/settings/api.'];
    if (status === 429) return ['RATE_LIMITED', 'Rate limited by the data API — try again shortly.'];
    return [code || 'UPSTREAM_ERROR', message || ('The data API returned HTTP ' + status)];
  }

  // ---------- Data API (v2) client ----------
  /**
   * opts.getKey()    -> API key (string, may be async). The key is only ever sent as the x-api-key header to apiBase.
   * opts.apiBase     -> default https://api.centaur.io/v2
   * opts.fetch       -> fetch implementation (default global fetch)
   * opts.session     -> optional async {get(key), set(key, value)} store (chrome.storage.session wrapper) for the cache
   */
  function createClient(opts = {}) {
    const API_BASE = (opts.apiBase || 'https://api.centaur.io/v2').replace(/\/+$/, '');
    const API_ROOT = API_BASE.replace(/\/v\d+$/, ''); // /healthz lives at the root, not under /v2
    const doFetch = opts.fetch || ((...a) => fetch(...a));
    const session = opts.session || null;
    const MAX_CALLS = 40; // latest calls returned per trader card (the UI shows 5, "Show all" reveals the rest)
    // Deep links into the data provider app (routes /traders/:traderId and /assets/:assetId from the app's route manifest)
    const traderUrl = (tid) => 'https://app.centaur.io/traders/' + encodeURIComponent(tid);
    const cache = new Map(); // url -> { value, expires }
    const inflight = new Map();
    const stats = { hits: 0, misses: 0, upstreamCalls: 0, upstreamErrors: 0, callsThisHour: 0, hourStartedAt: Date.now(), lastError: null };

    const countCall = () => {
      if (Date.now() - stats.hourStartedAt > 3600_000) { stats.hourStartedAt = Date.now(); stats.callsThisHour = 0; }
      stats.upstreamCalls++; stats.callsThisHour++;
    };
    function buildQuery(params = {}) {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) {
        if (v === undefined || v === null || v === '') continue;
        qs.set(k, Array.isArray(v) ? v.join(',') : String(v));
      }
      const s = qs.toString();
      return s ? '?' + s : '';
    }
    function prune() {
      const now = Date.now();
      for (const [k, v] of cache) if (v.expires <= now) cache.delete(k);
    }

    async function rawGet(url) {
      const key = await opts.getKey();
      if (!key) throw new ApiError(500, 'NO_API_KEY', 'No API key is configured.');
      countCall();
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 25_000);
      try {
        const res = await doFetch(url, { headers: { 'x-api-key': key, accept: 'application/json' }, signal: ctrl.signal });
        const body = await res.json().catch(() => null);
        if (!res.ok || !body || body.success === false) {
          const e = body && body.error ? body.error : {};
          const [code, message] = friendly(res.status, e.code, e.message);
          throw new ApiError(res.status, code, message, body && body.requestId);
        }
        return body.data;
      } catch (err) {
        stats.upstreamErrors++;
        const out = err instanceof ApiError ? err : err && err.name === 'AbortError' ? new ApiError(504, 'TIMEOUT', 'The data API timed out — try again shortly.')
          : new ApiError(0, 'NETWORK', 'Could not reach api.centaur.io — check your connection.');
        stats.lastError = { at: new Date().toISOString(), url: url.replace(API_ROOT, ''), code: out.code, status: out.status };
        throw out;
      } finally { clearTimeout(t); }
    }

    /** GET a data API v2 path. ttlMs = 0 disables caching. Returns the response's data object. */
    async function get(path, params = {}, ttlMs = 180_000) {
      const url = API_BASE + path + buildQuery(params);
      if (ttlMs > 0) {
        const hit = cache.get(url);
        if (hit && hit.expires > Date.now()) { stats.hits++; return hit.value; }
        if (session) {
          const saved = await session.get('c:' + url).catch(() => null);
          if (saved && saved.expires > Date.now()) { cache.set(url, saved); stats.hits++; return saved.value; }
        }
      }
      if (inflight.has(url)) return inflight.get(url);
      stats.misses++;
      const p = rawGet(url).then((value) => {
        if (ttlMs > 0) {
          const entry = { value, expires: Date.now() + ttlMs };
          cache.set(url, entry);
          if (cache.size > 600) prune();
          if (session) session.set('c:' + url, entry).catch(() => {});
        }
        return value;
      }).finally(() => inflight.delete(url));
      inflight.set(url, p);
      return p;
    }

    async function health() {
      const started = Date.now();
      try {
        countCall();
        const res = await doFetch(API_ROOT + '/healthz', { signal: AbortSignal.timeout(10_000) });
        const body = await res.json().catch(() => ({}));
        return { ok: res.ok && body.success !== false, status: body.data && body.data.status, latencyMs: Date.now() - started };
      } catch (err) {
        return { ok: false, error: 'unreachable', latencyMs: Date.now() - started };
      }
    }

    /** Cheap authenticated call proving the key works (throws BAD_KEY / RATE_LIMITED / ...). */
    async function verifyKey() {
      const d = await get('/traders', { sourcePlatforms: 'X', limit: 1 }, 0);
      return { ok: true, sample: d.results && d.results[0] ? d.results[0].name : null };
    }
    const clear = () => cache.clear();
    return { get, health, verifyKey, stats, clear, cacheSize: () => cache.size, API_BASE };
  }

  // ---------- SS card builders ----------
  /** opts.session: optional async {get,set} store used to persist the trader index across service-worker restarts. */
  function createStatSight(api, opts = {}) {
    const session = opts.session || null;
    const MAX_CALLS = 40; // latest calls returned per trader card (the UI shows 5, "Show all" reveals the rest)
    // Deep links into the data provider app (routes /traders/:traderId and /assets/:assetId from the app's route manifest)
    const traderUrl = (tid) => 'https://app.centaur.io/traders/' + encodeURIComponent(tid);

    const MIN = 60_000;
    const TTL = { index: 15 * MIN, profile: 15 * MIN, trader: 4 * MIN, ticker: 4 * MIN, signals: 5 * MIN, assets: 60 * MIN, messages: 30 * MIN, feed: 3 * MIN };

    // ---------- small helpers ----------
    const round = (n, d = 2) => (typeof n === 'number' && isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);
    const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };
    const uniq = (arr) => [...new Set(arr.filter((x) => x !== null && x !== undefined))];
    const normHandle = (h) => String(h || '').trim().replace(/^@/, '').toLowerCase();
    const notFound = (msg) => Object.assign(new Error(msg), { status: 404, code: 'NOT_FOUND' });

    function tierFor(t) {
      const n = t.positionCount || 0; const wr = t.winRate30d;
      if (n >= 10 && wr !== null && wr >= 60) return 'elite';
      if (n >= 10 && wr !== null && wr >= 50) return 'proven';
      if (n >= 3) return 'active';
      return 'tracked';
    }

    // ---------- trader handle index ----------
    const index = { byHandle: new Map(), byId: new Map(), builtAt: null, building: null, error: null };

    /** Follow meta.nextCursor for list endpoints (used when a trader/asset has more rows than one page). */
    async function paginateList(path, params, ttl, maxPages) {
      const out = []; let cursor; let pages = 0; let meta = null;
      do {
        const data = await api.get(path, { ...params, cursor }, ttl);
        out.push(...(data.results || []));
        meta = data.meta || null;
        cursor = meta && meta.hasMore ? meta.nextCursor : null;
      } while (cursor && ++pages < maxPages);
      return { results: out, meta };
    }

    async function paginate(path, params, maxPages = 30) {
      const out = []; let cursor; let pages = 0;
      do {
        const data = await api.get(path, { ...params, cursor }, 0);
        out.push(...(data.results || []));
        cursor = data.meta && data.meta.hasMore ? data.meta.nextCursor : null;
      } while (cursor && ++pages < maxPages);
      return out;
    }

    function summarizeStats(s) {
      if (!s) return null;
      const tb = (s.summary && s.summary.timeBasedPerformances) || {};
      const w = (k) => tb[k] ? { winRate: round(tb[k].winRatePercentage), avgReturn: round(tb[k].averageReturnPercentage), medianReturn: round(tb[k].medianReturnPercentage), sharpe: round(tb[k].sharpeRatio), positions: tb[k].positionsCount, coverage: tb[k].coverage ? round(tb[k].coverage.ratio, 3) : null } : null;
      return {
        windows: { '1D': w('1D'), '7D': w('7D'), '30D': w('30D') },
        directionBias: s.summary && s.summary.directionBias || null,
        assetFocus: (s.summary && s.summary.assetFocus) || [],
        tags: s.tags || [],
      };
    }

    async function buildIndex() {
      const traders = await paginate('/traders', { sourcePlatforms: 'X', limit: 200 });
      const activity = await paginate('/traders/activity', { sourcePlatforms: 'X', limit: 200, minPositionCount: 1 }).catch((e) => soft(e) || []);
      const posCount = new Map(activity.map((a) => [a.traderId, a.positionCount]));
      const statIds = traders.filter((t) => (posCount.get(t.id) || 0) >= 3).map((t) => t.id);
      const statsById = new Map();
      for (const ids of chunk(statIds, 200)) {
        const d = await api.get('/traders/stats', { traderIds: ids }, 0).catch(soft);
        for (const s of (d && d.results) || []) statsById.set(s.traderId, s);
      }
      const byHandle = new Map(); const byId = new Map();
      for (const t of traders) {
        const src = t.source || {};
        const st = summarizeStats(statsById.get(t.id));
        const w30 = st && st.windows['30D'];
        const entry = {
          id: t.id, name: t.name, slug: t.slug, handle: src.handle || null, displayName: src.displayName || t.name,
          avatarUrl: t.avatarUrl || src.avatarUrl || null, profileUrl: src.profileUrl || null, audience: src.audienceCount || null,
          positionCount: posCount.get(t.id) || 0,
          winRate30d: w30 ? w30.winRate : null, avgReturn30d: w30 ? w30.avgReturn : null,
          bias: st && st.directionBias ? st.directionBias.label : null,
        };
        entry.tier = tierFor(entry);
        byId.set(t.id, entry);
        if (entry.handle) byHandle.set(normHandle(entry.handle), entry);
      }
      index.byHandle = byHandle; index.byId = byId; index.builtAt = new Date(); index.error = null;
      if (session) session.set('statsight:index', { builtAt: index.builtAt.getTime(), entries: [...byId.values()] }).catch(() => {});
      return index;
    }

    async function restoreIndex() {
      if (index.builtAt || !session) return;
      const saved = await session.get('statsight:index').catch(() => null);
      if (!saved || !saved.builtAt || Date.now() - saved.builtAt > TTL.index) return;
      index.byId = new Map(saved.entries.map((e) => [e.id, e]));
      index.byHandle = new Map(saved.entries.filter((e) => e.handle).map((e) => [normHandle(e.handle), e]));
      index.builtAt = new Date(saved.builtAt);
    }

    async function ensureIndex() {
      await restoreIndex();
      const fresh = index.builtAt && Date.now() - index.builtAt.getTime() < TTL.index;
      if (fresh) return index;
      if (!index.building) {
        index.building = buildIndex().catch((e) => { index.error = e.message; if (!index.builtAt) throw e; return index; })
          .finally(() => { index.building = null; });
      }
      if (index.builtAt) return index; // serve stale while refreshing in the background
      return index.building;
    }

    async function handlesPayload() {
      await ensureIndex();
      const handles = {};
      for (const [h, t] of index.byHandle) {
        handles[h] = { id: t.id, name: t.displayName, slug: t.slug, tier: t.tier, winRate30d: t.winRate30d, positions: t.positionCount, bias: t.bias };
      }
      return { count: index.byHandle.size, builtAt: index.builtAt, ttlSeconds: TTL.index / 1000, handles };
    }

    // ---------- lookups with caching ----------
    const assetCache = new Map(); // id -> asset (long TTL; asset metadata is static)
    async function resolveAssets(ids) {
      const missing = uniq(ids).filter((id) => !assetCache.has(id));
      for (const part of chunk(missing, 200)) {
        const d = await api.get('/assets', { assetIds: part, limit: 200 }, TTL.assets).catch(soft);
        for (const a of (d && d.results) || []) assetCache.set(a.id, a);
      }
      const map = new Map();
      for (const id of uniq(ids)) if (assetCache.has(id)) map.set(id, assetCache.get(id));
      return map;
    }
    const assetLite = (a) => a ? { id: a.id, symbol: a.symbol, name: a.name, slug: a.slug, logoUrl: a.logoUrl, assetClass: a.resolvedAssetClass || a.assetClass } : null;

    async function resolveTraders(ids) {
      await ensureIndex().catch(soft);
      const map = new Map();
      const missing = [];
      for (const id of uniq(ids)) { if (index.byId.has(id)) map.set(id, index.byId.get(id)); else missing.push(id); }
      for (const part of chunk(missing, 200)) {
        const d = await api.get('/traders', { traderIds: part, limit: 200 }, TTL.profile).catch(soft);
        for (const t of (d && d.results) || []) {
          const src = t.source || {};
          map.set(t.id, { id: t.id, name: t.name, slug: t.slug, handle: src.handle || null, displayName: src.displayName || t.name, avatarUrl: t.avatarUrl || src.avatarUrl, profileUrl: src.profileUrl || null, platform: src.platform, audience: src.audienceCount || null, positionCount: null, winRate30d: null, tier: null });
        }
      }
      return map;
    }
    const traderLite = (t) => t ? { id: t.id, name: t.displayName || t.name, handle: t.handle, slug: t.slug, avatarUrl: t.avatarUrl, profileUrl: t.profileUrl, platform: t.platform || 'X', winRate30d: t.winRate30d ?? null, tier: t.tier || null, positions: t.positionCount ?? null } : null;

    async function resolveMessages(ids) {
      const map = new Map();
      for (const part of chunk(uniq(ids), 50)) {
        // messages default to a 90-day window; widen it so receipts for older calls still resolve
        const d = await api.get('/messages', { ids: part, limit: 200, startTime: '2023-01-01T00:00:00.000Z' }, TTL.messages).catch(soft);
        for (const m of (d && d.results) || []) {
          const pv = (m.source && m.source.preview) || {};
          map.set(m.id, { url: pv.url || null, text: pv.text ? pv.text.slice(0, 280) : null, writtenAt: pv.writtenAt || null, platform: (m.source && m.source.platform) || pv.platform || null });
        }
      }
      return map;
    }

    let signalsPromise = null; let signalsAt = 0;
    async function signals() {
      if (signalsPromise && Date.now() - signalsAt < TTL.signals) return signalsPromise;
      signalsAt = Date.now();
      const g = (p, params = {}) => api.get(p, params, TTL.signals).catch(soft);
      signalsPromise = Promise.all([
        g('/signals/smart-money', { limit: 50 }), g('/signals/trending', { limit: 50 }), g('/signals/crowd-fade', { limit: 50 }),
        g('/signals/specialist-ideas', { limit: 50 }), g('/signals/early-opportunities', { limit: 50 }), g('/signals/leaders-book'),
      ]).then(([smartMoney, trending, crowdFade, specialist, early, leaders]) => {
        if (!trending && !smartMoney) signalsAt = 0; // retry sooner if signals were unavailable
        return { smartMoney, trending, crowdFade, specialist, early, leaders };
      });
      return signalsPromise;
    }

    // ---------- trader card ----------
    async function resolveTraderId(handleOrId) {
      await ensureIndex().catch(soft);
      const raw = String(handleOrId || '').trim();
      const h = normHandle(raw);
      if (!h) throw notFound('Empty handle');
      if (index.byHandle.has(h)) return index.byHandle.get(h).id;
      if (/^\d+$/.test(h)) return Number(h);
      // slug or a handle the index has not seen yet (new trader) -> ask the data API directly
      const bySlug = await api.get('/traders', { traderRefs: h, limit: 5 }, TTL.profile).catch(soft);
      if (bySlug && bySlug.results && bySlug.results[0]) return bySlug.results[0].id;
      const search = await api.get('/traders', { search: h, limit: 20 }, TTL.profile).catch(soft);
      const hit = ((search && search.results) || []).find((t) => normHandle(t.source && t.source.handle) === h || t.slug === h);
      if (hit) return hit.id;
      throw notFound('@' + h + ' is not a tracked trader');
    }

    async function traderPayload(handleOrId) {
      const id = await resolveTraderId(handleOrId);
      const [profileRes, statsRes, openRes, eventsRes, viewsRes] = await Promise.all([
        api.get('/traders', { traderIds: id, limit: 1 }, TTL.profile),
        api.get('/traders/stats', { traderIds: id }, TTL.trader).catch(soft),
        paginateList('/positions/open', { traderIds: id, limit: 200 }, TTL.trader, 3).catch(soft),
        paginateList('/events', { traderIds: id, limit: 200 }, TTL.trader, 2).catch(soft),
        paginateList('/views', { traderIds: id, limit: 200 }, TTL.trader, 2).catch(soft),
      ]);
      const t = profileRes.results && profileRes.results[0];
      if (!t) throw notFound('Trader ' + id + ' not found');
      const src = t.source || {};
      const st = summarizeStats(statsRes && statsRes.results && statsRes.results[0]);
      const open = (openRes && openRes.results) || [];
      const events = (eventsRes && eventsRes.results) || [];
      const views = (viewsRes && viewsRes.results) || [];
      const visibleEvents = events.filter((e) => !e.autoGenerated); // hide system events in UIs

      const assetIds = [...open.map((p) => p.assetId), ...events.map((e) => e.assetId), ...views.map((v) => v.assetId), ...((st && st.assetFocus) || []).map((a) => a.assetId)];
      const [assets, messages] = await Promise.all([
        resolveAssets(assetIds),
        resolveMessages([...visibleEvents.slice(0, MAX_CALLS).map((e) => e.messageId), ...views.slice(0, MAX_CALLS).map((v) => v.messageId)]),
      ]);
      const openByPos = new Map(open.map((p) => [p.id, p]));

      const positions = open
        .map((p) => ({ id: p.id, asset: assetLite(assets.get(p.assetId)), direction: p.direction, openAt: p.openAt, openPrice: round(p.openPrice, 6), currentPrice: round(p.currentPrice, 6), returnPct: round(p.currentReturnPercentage), quote: p.quoteSymbol }))
        .sort((a, b) => new Date(b.openAt) - new Date(a.openAt));
      const priced = positions.filter((p) => p.returnPct !== null);
      const positionSummary = {
        open: positions.length,
        long: positions.filter((p) => p.direction === 'long').length,
        short: positions.filter((p) => p.direction === 'short').length,
        inProfit: priced.filter((p) => p.returnPct > 0).length,
        avgOpenReturnPct: priced.length ? round(priced.reduce((s, p) => s + p.returnPct, 0) / priced.length) : null,
      };

      const calls = [
        ...visibleEvents.map((e) => {
          const m = messages.get(e.messageId); const pos = openByPos.get(e.positionId);
          return { kind: 'trade', type: e.type, direction: e.direction, asset: assetLite(assets.get(e.assetId)), at: e.timeOfEvent, price: round(e.price, 6), quote: e.quoteSymbol,
            flags: { assumed: !!e.assumed, retrospective: !!e.retrospective }, stillOpen: !!pos, openReturnPct: pos ? round(pos.currentReturnPercentage) : null,
            messageId: e.messageId, receipt: m ? { url: m.url, text: m.text } : null };
        }),
        ...views.map((v) => {
          const m = messages.get(v.messageId);
          return { kind: 'view', type: 'view', direction: v.direction, asset: assetLite(assets.get(v.assetId)), at: v.writtenAt, messageId: v.messageId, receipt: m ? { url: m.url, text: m.text } : null };
        }),
      ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, MAX_CALLS);

      // Theses on the assets this trader is most involved with; flag ones the trader personally backs.
      const focus = uniq([...positions.slice(0, 6).map((p) => p.asset && p.asset.id), ...views.slice(0, 6).map((v) => v.assetId), ...((st && st.assetFocus) || []).slice(0, 3).map((a) => a.assetId)]).slice(0, 4);
      const dirByAsset = new Map(); for (const p of positions) if (p.asset && !dirByAsset.has(p.asset.id)) dirByAsset.set(p.asset.id, p.direction);
      for (const v of views) if (!dirByAsset.has(v.assetId)) dirByAsset.set(v.assetId, v.direction);
      const thesisLists = await Promise.all(focus.map((aid) => api.get('/assets/' + aid + '/theses', { limit: 10 }, TTL.ticker).catch(soft)));
      let theses = [];
      thesisLists.forEach((tl, i) => {
        const aid = focus[i];
        for (const th of (tl && tl.theses) || []) {
          if (th.kind === 'technical' || !th.mustBeTrue) continue;
          const backed = (th.latestSupport || []).some((s) => s.traderId === id);
          const aligned = dirByAsset.get(aid) === th.side;
          if (!backed && !aligned) continue;
          theses.push({ ...thesisLite(th), asset: assetLite(assets.get(aid) || assetCache.get(aid)), backedByTrader: backed, alignedWithPosition: aligned });
        }
      });
      theses = theses.sort((a, b) => (b.backedByTrader - a.backedByTrader) || (b.importance - a.importance)).slice(0, 4);

      // Data-quality breakdown straight from the event flags
      const trust = {
        eventsSampled: events.length,
        direct: events.filter((e) => !e.assumed && !e.retrospective && !e.autoGenerated).length,
        inferred: events.filter((e) => e.assumed && !e.autoGenerated).length,
        lateReported: events.filter((e) => e.retrospective && !e.autoGenerated).length,
        systemGenerated: events.filter((e) => e.autoGenerated).length,
        receiptsLinked: calls.filter((c) => c.receipt && c.receipt.url).length,
        callsShown: calls.length,
        scoringCoverage30d: st && st.windows['30D'] ? st.windows['30D'].coverage : null,
      };
      const considered = trust.direct + trust.inferred + trust.lateReported;
      trust.directSharePct = considered ? round((trust.direct / considered) * 100, 0) : null;
      trust.label = trust.directSharePct === null ? 'no recent events' : trust.directSharePct >= 70 ? 'mostly explicit calls' : trust.directSharePct >= 40 ? 'mixed explicit / inferred' : 'mostly inferred';

      const idx = index.byId.get(id);
      const w30 = st && st.windows['30D'];
      return {
        type: 'trader', fetchedAt: new Date().toISOString(),
        trader: { id, name: t.name, slug: t.slug, handle: src.handle, displayName: src.displayName || t.name, avatarUrl: t.avatarUrl || src.avatarUrl, profileUrl: src.profileUrl, platform: src.platform, audience: src.audienceCount, tier: idx ? idx.tier : tierFor({ positionCount: w30 ? w30.positions : 0, winRate30d: w30 ? w30.winRate : null }) },
        stats: st ? { windows: st.windows, directionBias: st.directionBias, topAssets: (st.assetFocus || []).slice(0, 5).map((a) => ({ asset: assetLite(assets.get(a.assetId)), positions: a.positionsCount, sharePct: round(a.sharePercentage, 1) })), tags: st.tags } : null,
        positionSummary: { ...positionSummary, total: positions.length }, positions, calls, theses, trust,
        links: { page: traderUrl(id) },
      };
    }

    function thesisLite(th) {
      return { id: th.id, side: th.side, kind: th.kind, title: th.title, statement: th.statement, category: th.category, horizon: th.horizon, mustBeTrue: th.mustBeTrue, wrongIf: th.wrongIf, status: th.status,
        importance: round(th.importance, 1), backers: th.backerCount, firstVoicedAt: th.firstVoicedAt, lastSupportAt: th.lastSupportAt, debate: th.debate ? { crux: th.debate.crux } : null, support: th.supportCounts || null };
    }

    // ---------- ticker card ----------
    async function resolveAsset(symbol) {
      const s = String(symbol || '').trim().replace(/^\$/, '');
      if (!s) throw notFound('Empty ticker');
      const up = s.toUpperCase();
      let d = await api.get('/assets', { assetRefs: up, limit: 10 }, TTL.assets).catch(soft);
      let list = (d && d.results) || [];
      if (!list.length) { d = await api.get('/assets', { search: s, limit: 10 }, TTL.assets).catch(soft); list = (d && d.results) || []; }
      const exact = list.find((a) => (a.symbol || '').toUpperCase() === up) || list.find((a) => (a.instruments || []).some((i) => (i.ticker || '').toUpperCase() === up));
      const a = exact || list[0];
      if (!a) throw notFound('$' + up + ' is not covered');
      assetCache.set(a.id, a);
      return a;
    }

    async function tickerPayload(symbol) {
      const asset = await resolveAsset(symbol);
      const id = asset.id;
      const [statsRes, posRes, thesesRes, openRes, viewsRes, sig] = await Promise.all([
        api.get('/assets/stats', { assetIds: id }, TTL.ticker).catch(soft),
        api.get('/assets/positioning', { assetIds: id }, TTL.ticker).catch(soft),
        api.get('/assets/' + id + '/theses', { limit: 15 }, TTL.ticker).catch(soft),
        paginateList('/positions/open', { assetIds: id, limit: 200 }, TTL.ticker, 3).catch(soft),
        api.get('/views', { assetIds: id, limit: 50 }, TTL.ticker).catch(soft),
        signals(),
      ]);
      const summary = statsRes && statsRes.results && statsRes.results[0] && statsRes.results[0].summary;
      const positioning = posRes && posRes.results && posRes.results[0];
      const open = (openRes && openRes.results) || [];
      const views = (viewsRes && viewsRes.results) || [];

      // Group open positions by trader (a trader can hold several entries on one asset)
      const byTrader = new Map();
      for (const p of open) {
        const k = p.traderId + ':' + p.direction;
        const cur = byTrader.get(k) || { traderId: p.traderId, direction: p.direction, entries: 0, returnPct: null, openAt: p.openAt };
        cur.entries++; if (p.currentReturnPercentage !== null && p.currentReturnPercentage !== undefined) cur.returnPct = round(p.currentReturnPercentage);
        if (new Date(p.openAt) > new Date(cur.openAt)) cur.openAt = p.openAt;
        byTrader.set(k, cur);
      }
      const top = (summary && summary.topTraderIds) || { long: [], short: [] };
      const traderIds = uniq([...[...byTrader.values()].map((x) => x.traderId), ...views.map((v) => v.traderId), ...top.long, ...top.short]);
      const [traders, messages] = await Promise.all([resolveTraders(traderIds), resolveMessages(views.slice(0, 20).map((v) => v.messageId))]);

      const score = (x) => { const t = traders.get(x.traderId); const wr = t && t.winRate30d !== null && t.winRate30d !== undefined ? t.winRate30d : 45; const n = t && t.positionCount ? t.positionCount : 1; return (top.long.includes(x.traderId) || top.short.includes(x.traderId) ? 1000 : 0) + wr * Math.log10(n + 9); };
      const side = (dir) => [...byTrader.values()].filter((x) => x.direction === dir).sort((a, b) => score(b) - score(a)).slice(0, 25)
        .map((x) => ({ trader: traderLite(traders.get(x.traderId)), entries: x.entries, openReturnPct: x.returnPct, openedAt: x.openAt, topPick: top[dir].includes(x.traderId) }));

      const find = (res, key = 'results') => (res && res[key] ? res[key].find((r) => r.assetId === id) : null) || null;
      const sm = find(sig.smartMoney);
      const signalsOut = {
        smartMoneyVsCrowd: sm ? { gap: sm.gap, smart: pickSide(sm.smart), crowd: pickSide(sm.crowd) } : null,
        trending: (() => { const r = find(sig.trending); return r ? { direction: r.direction, traders: r.traderCount, delta7d: r.delta, openReturnPct: r.openReturnPercent } : null; })(),
        crowdFade: (() => { const r = find(sig.crowdFade); return r ? { crowdDirection: r.direction, fadeDirection: r.fadeDirection, net: r.net, traders: r.traderCount, openReturnPct: r.openReturnPercent } : null; })(),
        specialistIdea: (() => { const r = find(sig.specialist); return r ? { direction: r.direction, specialists: r.specialists ? r.specialists.length : r.traderCount, openReturnPct: r.openReturnPercent } : null; })(),
        earlyOpportunity: (() => { const r = find(sig.early); return r ? { direction: r.direction, traders: r.traderCount, movementPct: r.movementPercent } : null; })(),
        leadersConfluence: (() => { const r = find(sig.leaders, 'confluence'); return r ? { direction: r.direction, leaders: r.traderCount, openReturnPct: r.openReturnPercent } : null; })(),
      };
      if (signalsOut.specialistIdea) {
        const r = find(sig.specialist); const sp = await resolveTraders(r.specialists.map((s) => s.traderId));
        signalsOut.specialistIdea.who = r.specialists.slice(0, 4).map((s) => ({ trader: traderLite(sp.get(s.traderId)), winRate: s.winRatePercent, evaluated: s.evaluatedCount }));
      }

      const all = ((thesesRes && thesesRes.theses) || []).map(thesisLite);
      const theses = { bull: all.filter((t) => t.side === 'long').slice(0, 3), bear: all.filter((t) => t.side === 'short').slice(0, 3), technical: all.find((t) => t.side === 'both') || null, total: all.length };

      const recentViews = views.slice(0, 20).map((v) => { const m = messages.get(v.messageId); return { trader: traderLite(traders.get(v.traderId)), direction: v.direction, at: v.writtenAt, receipt: m ? { url: m.url, text: m.text } : null }; });
      const ms = summary && summary.marketPositioning;
      const priceRef = open.find((p) => typeof p.currentPrice === 'number');
      return {
        type: 'ticker', fetchedAt: new Date().toISOString(),
        links: { page: 'https://app.centaur.io/assets/' + encodeURIComponent(id) },
    asset: { ...assetLite(asset), currentPrice: priceRef ? round(priceRef.currentPrice, 6) : (sm && sm.smart ? sm.smart.currentPrice : null), quote: priceRef ? priceRef.quoteSymbol : null },
        positioning: {
          openNow: positioning ? { long: positioning.openLongPositionsCount, short: positioning.openShortPositionsCount, holders: positioning.distinctHoldersCount, longPct: positioning.longPercentage, shortPct: positioning.shortPercentage, computedAt: positioning.dataComputedAt } : null,
          allTime: ms ? { label: ms.label, long: ms.longCount, short: ms.shortCount, longPct: ms.longPercentage, shortPct: ms.shortPercentage } : null,
        },
        signals: signalsOut,
        bulls: side('long'), bears: side('short'),
        theses, recentViews,
      };
    }
    const pickSide = (s) => s ? { direction: s.direction, longs: s.longs, shorts: s.shorts, net: s.net, eligible: s.eligibleCount, openReturnPct: s.openReturnPercent } : null;

    // ---------- featured (sandbox content) ----------
    let featuredCache = null;
    async function featuredPayload() {
      if (featuredCache && Date.now() - featuredCache.at < TTL.feed) return featuredCache.value;
      await ensureIndex();
      const [sig, feed] = await Promise.all([signals(), api.get('/feed', { limit: 60 }, TTL.feed).catch(soft)]);
      const trendingIds = ((sig.trending && sig.trending.results) || []).slice(0, 14).map((r) => r.assetId);
      const assets = await resolveAssets(trendingIds);
      const tickers = ((sig.trending && sig.trending.results) || []).slice(0, 14).map((r) => ({ ...assetLite(assets.get(r.assetId)), direction: r.direction, traders: r.traderCount, delta7d: r.delta })).filter((t) => t.symbol);

      const traders = [...index.byId.values()].filter((t) => t.handle && t.positionCount >= 10 && t.winRate30d !== null)
        .sort((a, b) => b.winRate30d * Math.log10(b.positionCount + 9) - a.winRate30d * Math.log10(a.positionCount + 9)).slice(0, 14)
        .map((t) => ({ handle: t.handle, name: t.displayName, avatarUrl: t.avatarUrl, tier: t.tier, winRate30d: t.winRate30d, positions: t.positionCount }));

      const feedAssetIds = []; for (const m of (feed && feed.results) || []) for (const x of [...(m.views || []), ...(m.events || [])]) if (x.assetId) feedAssetIds.push(x.assetId);
      const feedAssets = await resolveAssets(feedAssetIds);
      const posts = ((feed && feed.results) || []).filter((m) => m.source && m.source.platform === 'X' && m.source.identity && m.source.identity.handle && m.source.text)
        .slice(0, 25).map((m) => {
          const id = m.source.identity;
          const syms = uniq([...(m.views || []), ...(m.events || [])].map((x) => (x.asset && x.asset.symbol) || (feedAssets.get(x.assetId) || {}).symbol));
          return { id: m.id, handle: id.handle, name: id.displayName, avatarUrl: id.avatarUrl, url: m.source.url, text: m.source.text, writtenAt: m.writtenAt, tickers: syms,
            calls: [...(m.views || []), ...(m.events || [])].map((x) => ({ symbol: (x.asset && x.asset.symbol) || (feedAssets.get(x.assetId) || {}).symbol, direction: x.direction, kind: x.type || 'view' })) };
        });
      const value = { builtAt: new Date().toISOString(), trackedHandles: index.byHandle.size, traders, tickers, posts };
      featuredCache = { at: Date.now(), value };
      return value;
    }

    function indexStatus() { return { handles: index.byHandle.size, traders: index.byId.size, builtAt: index.builtAt, building: !!index.building, error: index.error }; }


    return { ensureIndex, handlesPayload, traderPayload, tickerPayload, featuredPayload, indexStatus };
  }

  return { createClient, createStatSight, ApiError, FATAL, soft };
});
