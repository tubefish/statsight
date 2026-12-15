// StatSight backend: caches live trader data from the v2 API and serves hover-card payloads + the web sandbox.
const path = require('path');
const express = require('express');
const cors = require('cors');
const core = require('../extension/statsight-core.js'); // shared with the Chrome extension (direct-key mode)

const api = core.createClient({ getKey: () => process.env.CENTAUR_API_KEY, apiBase: process.env.CENTAUR_API_BASE });
const ss = core.createStatSight(api);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const startedAt = Date.now();

app.disable('x-powered-by');
app.use(cors({ origin: '*', methods: ['GET', 'OPTIONS'] }));

const wrap = (fn) => async (req, res) => {
  try {
    res.set('Cache-Control', 'public, max-age=60');
    res.json(await fn(req, res));
  } catch (err) {
    const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    res.status(err.code === 'BAD_KEY' ? 502 : status).json({ error: { code: err.code || 'ERROR', message: err.message } });
  }
};

app.get('/api/health', wrap(async () => {
  const upstream = await api.health();
  const s = api.stats;
  return {
    product: 'StatSight',
    status: upstream.ok ? 'ok' : 'degraded',
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    api: { base: api.API_BASE, reachable: upstream.ok, latencyMs: upstream.latencyMs, apiKeyConfigured: !!process.env.CENTAUR_API_KEY },
    index: ss.indexStatus(),
    cache: { entries: api.cacheSize(), hits: s.hits, misses: s.misses, hitRatePct: s.hits + s.misses ? Math.round((s.hits / (s.hits + s.misses)) * 100) : null, upstreamCalls: s.upstreamCalls, upstreamCallsThisHour: s.callsThisHour, upstreamErrors: s.upstreamErrors, lastError: s.lastError },
  };
}));

app.get('/api/handles', wrap(() => ss.handlesPayload()));
app.get('/api/trader/:handleOrId', wrap((req) => ss.traderPayload(req.params.handleOrId)));
app.get('/api/ticker/:symbol', wrap((req) => {
  const s = String(req.params.symbol || '').replace(/^\$/, '');
  if (!/^[A-Za-z0-9._-]{1,15}$/.test(s)) throw Object.assign(new Error('Invalid ticker'), { status: 400, code: 'BAD_TICKER' });
  return ss.tickerPayload(s);
}));
app.get('/api/featured', wrap(() => ss.featuredPayload()));

// Web sandbox + the exact same card renderer/styles the Chrome extension ships with
const ext = path.join(__dirname, '..', 'extension');
app.get('/statsight-card.js', (req, res) => res.sendFile(path.join(ext, 'statsight-card.js')));
app.get('/statsight.css', (req, res) => res.sendFile(path.join(ext, 'styles.css')));
app.get('/statsight-extension.zip', (req, res, next) => res.sendFile(path.join(__dirname, '..', 'web', 'statsight-extension.zip'), (e) => e && next()));
app.use(express.static(path.join(__dirname, '..', 'web'), { extensions: ['html'] }));
app.use('/icons', express.static(path.join(ext, 'icons')));

app.use('/api', (req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown endpoint' } }));

app.listen(PORT, () => {
  console.log('[statsight] listening on http://localhost:' + PORT);
  ss.ensureIndex().then(() => console.log('[statsight] handle index ready:', ss.indexStatus().handles, 'X handles'))
    .catch((e) => console.error('[statsight] index build failed:', e.message));
});
