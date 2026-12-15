# StatSight

*Powered by Centaur.*

**Hover a tracked trader's StatSight badge, or any $TICKER, on X and see their real track record, right in your feed.**

Crypto Twitter is full of calls with no accountability. StatSight is a Chrome extension (Manifest V3) plus a small live backend. It puts verified trader data on top of X:

- **Tracked traders get a badge** next to their @handle (tweet authors and @mentions, Who to follow, X hover cards), labelled **Check Trader Stats**. Every badge uses the same light-blue pill, whatever the trader's tier. Hover or click the badge (not the name or @handle) for a card with:
  - verified win rate and returns (7D/30D), long/short bias
  - open positions with live P&L
  - latest calls, each linked to the **source post as a receipt ↗**
  - the **theses** behind their book (*must be true* / *wrong if*)
  - a **data-quality breakdown**: explicit vs inferred vs late-reported calls, receipts linked, price coverage
- **$TICKER cashtags become hoverable.** The card shows:
  - how tracked traders are positioned right now (long vs short)
  - live market signals: Smart Money vs Crowd, Leaders' Book, Specialist Ideas, Trending, Crowd Fade, Early Opportunities
  - the top bulls and bears currently in the trade
  - the strongest live bull and bear theses, and the latest calls with receipts
- **Web sandbox** at `/`: an X-style feed of real posts parsed into calls, with the exact same hover cards, plus a search bar for any @handle or $TICKER. Judges can try it without installing anything.

All numbers come live from the trader-data v2 API. Nothing is mocked.

---

## Choose how the extension gets its data

Click the StatSight toolbar icon and pick a mode:

| Mode | Best for | Setup |
|---|---|---|
| **Hosted backend** (default) | Easiest. Nothing to paste. | A StatSight backend must be running: your local one (`http://localhost:3000`) or a deployed URL. Enter it under *Backend URL* and click **Save**. |
| **My own API key** | No server at all. | Paste your API key, then click **Save**. The extension calls `api.centaur.io` directly. |

Get a Centaur API key at https://app.centaur.io/settings/api (the free tier is enough: 1,000 requests/hour).

**Own-key mode details**
- Buttons: **Save** verifies the key with the API before storing it. **Test** checks the typed or saved key. **Clear** removes it.
- The key is stored only in `chrome.storage.local` on this device. It is never synced, never shown again, never logged, and not readable by the X page or the content script. It is sent only to `api.centaur.io` as the `x-api-key` header.
- The extension's permissions are `storage` plus host access to `https://api.centaur.io/*`, and nothing else.
- It builds exactly the same cards as the server, because both run the same shared module (`extension/statsight-core.js`).
- Caching uses the same TTLs as the server, kept in memory and in `chrome.storage.session`. Cached cards are cleared when the key changes or the browser restarts.
- The status dot and text show the active mode and whether it is connected.
- Errors are never silent. A bad or revoked key (HTTP 401/403) shows "The API rejected the API key…" in the popup and on the hover card. A 429 shows "Rate limited by the data API — try again shortly."

## Quick start for the hosted backend (about 5 minutes)

You need Node.js 22.9 or newer and an API key (see above). Skip this section if you only use own-key mode.

~~~bash
git clone <this repo> statsight && cd statsight
cp .env.example .env          # then paste your key into CENTAUR_API_KEY
npm install
npm start                     # → http://localhost:3000
~~~

Open http://localhost:3000 for the web sandbox. Hover a trader's badge or a highlighted $TICKER, or search one.

Sanity checks:

~~~bash
curl localhost:3000/api/health
curl localhost:3000/api/trader/PeterSchiff
curl localhost:3000/api/ticker/BTC
npm run check                 # syntax, manifest and secret-leak checks
~~~

## Load the Chrome extension (30 seconds)

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and select the `extension/` folder. You can also download the zip from the sandbox page and pick the unzipped `statsight` folder.
3. Click the StatSight toolbar icon and choose a mode:
   - **Hosted backend**: the URL defaults to `http://localhost:3000`. Change it to your deployed URL if needed, then click **Save**.
   - **My own API key**: paste your key and click **Save**. No server is needed.

   A green dot means it's connected.
4. Open https://x.com and scroll. Tracked traders show a light-blue **Check Trader Stats** badge. Hover or click the badge, or hover any $TICKER.

Inside the trader card, the tier chip is colour-coded (Elite gold, Proven green, Active/Tracked light blue) and a small line under the card explains the tier, e.g. *Elite: 60%+ win rate over 10+ calls (30D)*. Lists that are cut off (open positions, latest calls, top bulls/bears) have a **Show all (N)** button that expands them inline, and **Show less** to collapse again. The **View full stats ↗** link in the card footer opens that trader's (or asset's) page in the data provider app.

Hovering or clicking the tier chip opens a small legend popup that explains all four tiers (Elite, Proven, Active, Tracked) and highlights the trader's current tier.

The popup also has a quick lookup box and toggles for badges and ticker cards.

## Architecture

~~~
 x.com tab                       Chrome extension (MV3)                     StatSight backend (Node/Express)          Data API v2
 ┌───────────────┐  DOM scan   ┌──────────────────────────┐  message   ┌────────────────────────────────┐  x-api-key  ┌──────────────┐
 │ tweets, @, $  │◀──────────▶ │ content.js + statsight-card.js │──────────▶│ /api/handles  (15 min cache)    │────────────▶│ /traders ...  │
 └───────────────┘ badges/cards│ background.js (fetch)     │           │ /api/trader/:h (4 min cache)    │             │ /positions    │
                               │ popup.html (settings)     │◀──────────│ /api/ticker/:s (4 min cache)    │◀────────────│ /signals/*    │
                               └──────────────────────────┘    JSON   │ /api/featured, /api/health, /   │             └──────────────┘
                                                                       └────────────────────────────────┘
~~~

- **Hosted mode:** the API key stays on the server. The extension only talks to the StatSight backend (CORS `*`).
- **Own-key mode:** the service worker calls `api.centaur.io` itself with the user's key, and the same shared code builds the cards.
- **Caching** is in-memory with TTLs and in-flight de-duplication:
  - handle index: 15 min
  - trader/ticker cards: 4 min
  - signals: 5 min
  - asset metadata: 60 min
  - receipts: 30 min

  A cold card takes about 6–10 API calls. Warm hovers come back in about 2 ms, which keeps us far below the 1,000 requests/hour free-tier limit. The extension also caches cards for 3 minutes and the handle index for 15 minutes.
- **Performance on X:**
  - One batched `MutationObserver` processes only newly added nodes during idle time.
  - Hover handling uses document-level delegation and a single shared popover. The popover is viewport-aware and stays open while you move onto it, so receipt links are clickable.
- **Shared UI:**
  - `extension/statsight-card.js` and `extension/styles.css` are the single source for card rendering and hover behaviour.
  - The backend serves those same files to the sandbox at `/statsight-card.js` and `/statsight.css`.

### Backend endpoints

| Endpoint | What it returns |
|---|---|
| `GET /api/health` | Status, data API reachability/latency, handle-index status, cache hit rate, upstream call counts |
| `GET /api/handles` | Every tracked **X** trader, keyed by lowercase handle → `{id, name, slug, tier, winRate30d, positions, bias}` |
| `GET /api/trader/:handleOrId` | Full trader card: profile, 1D/7D/30D stats, bias, top assets, open positions, calls with receipts, theses, trust breakdown. Accepts X handle, trader id or slug |
| `GET /api/ticker/:symbol` | Full ticker card: asset, positioning now + all-time, six market signals, top bulls/bears, live bull/bear theses, recent calls with receipts |
| `GET /api/featured` | Sandbox content: live X posts from the curated feed, top tracked traders, 7D trending tickers |

### Data API v2 endpoints used

| API endpoint | Used for |
|---|---|
| `GET /v2/traders?sourcePlatforms=X` (paginated) | Handle index (`source.handle`, `source.profileUrl`, `source.audienceCount`), trader profiles, slug/search fallback |
| `GET /v2/traders/activity` | Position counts for badge tiers |
| `GET /v2/traders/stats` | Win rate / avg & median return / Sharpe per window, direction bias, asset focus, coverage |
| `GET /v2/positions/open` | A trader's open book; who is long/short an asset right now |
| `GET /v2/events` | Trade calls (open/close/increase…) with `assumed` / `retrospective` / `autoGenerated` flags → trust breakdown |
| `GET /v2/views` | Directional trade views |
| `GET /v2/messages?ids=` | Resolves each call's `messageId` to the source post URL + text (the receipt) |
| `GET /v2/assets` (`assetRefs`, `search`, `assetIds`) | `$TICKER` → asset resolution and symbols/logos |
| `GET /v2/assets/stats`, `GET /v2/assets/positioning` | All-time positioning, top long/short trader ids, current open long/short counts |
| `GET /v2/assets/{assetId}/theses` | Live theses with `mustBeTrue`, `wrongIf`, status, backers, debate crux, latest support |
| `GET /v2/signals/smart-money`, `trending`, `crowd-fade`, `specialist-ideas`, `early-opportunities`, `leaders-book` | Signal chips on ticker cards |
| `GET /v2/feed` | Real parsed X posts for the sandbox |
| `GET /healthz` (API root, not under /v2) | Connectivity check |

## Deploy

The backend is a single stateless Node process. Set `CENTAUR_API_KEY` as a secret env var. `PORT` is read automatically.

- **Render (one click):**
  1. Push this repo to GitHub.
  2. In Render, choose **New → Blueprint** and select the repo. `render.yaml` is picked up.
  3. Enter `CENTAUR_API_KEY` when prompted.
- **Railway:** New Project → Deploy from GitHub repo. Add the variable `CENTAUR_API_KEY`. The start command `npm start` is detected automatically.
- **Fly.io:** `fly launch` (Node is auto-detected), then `fly secrets set CENTAUR_API_KEY=...` and `fly deploy`.

After deploying, open the extension popup, set the backend URL to your `https://…` URL and click Save.

## Project layout

~~~
server/        index.js (Express app + routes; uses the shared core)
extension/     statsight-core.js (SHARED: data API client + TTL cache + card builders; used by server and extension) · manifest.json · content.js · background.js · popup.html/js/css · statsight-card.js · styles.css · icons/
web/           index.html · sandbox.js · sandbox.css · statsight-extension.zip (npm run zip)
scripts/       check.js (npm run check) · make_icons.py (npm run icons) · zip_extension.py (npm run zip)
render.yaml    Render blueprint
~~~

## Notes

- **Tiers:**
  - *Elite*: ≥10 scored positions and a 30-day win rate of 60% or more.
  - *Proven*: ≥10 scored positions and 50% or more.
  - *Active*: ≥3 positions.

  The win rate is the API's `timeBasedPerformances["30D"].winRatePercentage`, which scores each call 30 days after entry.
- System `autoGenerated` events are hidden from the call list. They are still counted in the trust breakdown.
- The handle index covers traders whose source platform is X. Telegram-sourced traders still appear by name in ticker cards (bulls/bears).

MIT licensed.
