# Krikbuzz Live

An original responsive cricket match centre with an Express API, TypeScript cricket engine, PostgreSQL persistence, WebSockets, predictions, moderated chat and a grounded match assistant. All cricket deliveries are simulated; this is not an official live cricket data provider.

## Run on Windows, macOS or Linux

Install Node.js 24 LTS. Open the project in VS Code, then run:

```bash
npm ci
npm run build
npm start
```

Open **http://localhost:5000**. The default uses persistent embedded PostgreSQL (PGlite, in `data/postgres`) so no database installation is needed. The demo runs every 2.5 seconds; use `npm run dev` for Vite hot reload at http://localhost:5173. Copy `.env.example` to `.env` for a stable JWT secret, admin seed credentials, Gemini and external dependencies. Do not commit .env.

To use Gemini, configure `GEMINI_API_KEY` and an available `GEMINI_MODEL` in .env. Without a key, local development uses deterministic commentary, a rule-based moderation filter, and verified data answers. Production chat fails closed if Gemini is missing or unavailable. Live ball delivery continues.

## Production-like PostgreSQL and Redis deployment

Set `POSTGRES_PASSWORD`, `JWT_SECRET`, `GEMINI_API_KEY` and optional admin variables in .env, then:

```bash
docker compose up --build -d
```

Open http://localhost:8080. The composition includes two API/WebSocket processes, PostgreSQL, Redis, BullMQ consumers and Nginx. Every instance can attempt simulation; a PostgreSQL transaction advisory lock and timestamp gate coordinate attempts. Production TLS, public hostname, secure secret management and verified multi-instance load tests are required before releasing publicly.

The published ChatGPT Site provides the official video viewer, optional server-side video discovery and a **browser-local simulator preview**. Its simulated match features have no external database, app authentication or WebSocket backend. For the evaluation contract deploy the real Express server above. The viewer and simulator are intentionally separate.

## Architecture

```mermaid
flowchart TD
 U[React client] -->|HTTP and native WebSocket| N[Nginx]
 N --> A1[API and WS 1]
 N --> A2[API and WS 2]
 A1 --> DB[(PostgreSQL)]
 A2 --> DB
 DB --> O[Transactional outbox]
 O --> R[Redis Pub/Sub]
 R --> A1
 R --> A2
 O --> Q[BullMQ]
 Q --> W[Commentary worker]
 W --> G[Gemini]
 W --> DB
 A1 -->|Replay by seq| DB
```

The DB schema is installed on first launch, in `server/db.ts`. SQL is parameterized. This implementation deliberately uses pg SQL for explicit transactions and embedded PostgreSQL local testing (instead of Prisma), npm rather than pnpm, and React CSS/local state rather than Tailwind/shadcn/Zustand. Workers run in API processes; the timestamp/advisory-lock gate prevents multiple deliveries per normal simulator interval.

### Data model

- users: unique normalized email, role, bcrypt hash, nullable ISO 3166-1 alpha-2 country code for existing accounts.
- matches: permanent ID, sequence watermark, authoritative full score snapshot.
- balls: immutable matchId+seq primary key; indexed innings/over; complete outcome and score snapshot.
- predictions: unique fan+match+innings+over, immutable choice, nullable settlement.
- chat: approved messages, persistent user identity.
- commentary: ball foreign key, stored text and source.
- summaries: verified innings highlights.
- outbox: durable event publication. Consumers tolerate duplicates.

### Reconnection

Client sends last applied seq with `/ws?matchId=demo&since=...`. Server registers it as a replaying subscriber first, buffers new live deliveries, queries stored deliveries, and drains the contiguous sequence buffer before live mode. Sequence reconciliation finds clients behind the database watermark and replays missing balls. Fan state is updated from immutable snapshots; already-applied sequences are ignored. Pub/Sub is not the source of truth. Client keeps a local ball snapshot, reconnects with jittered exponential backoff and requests REST recovery for unexpected gaps.

### Predictions

Innings IDs increase across match cycles. Overs are one-based. While over N is underway, fans predict N+1; before the first delivery attempt of a new over they may predict that over. Insertion and simulation share the same database lock and transaction; wides and no-balls lock the over too. Settled total includes extras. Exact bucket gets 10, adjacent 3, other 0. Only pending rows are settled, avoiding double credit. Unstarted overs are removed when an innings terminates. Match settlement is deterministic; score and stored events are committed atomically.

### AI grounding

Gemini chooses from two verified commentary lines based on the immutable outcome, rather than free-writing unverified shot details. Five deliveries are grouped into one asynchronous structured-JSON request; the response is validated against the batch sequence IDs and can only select one of the two preverified lines for each ball. The deterministic line is present in the ball event immediately, so simulation, storage and WebSocket fan-out never wait for Gemini. If fewer than four deliveries arrive before the batch window expires, the batch is rate-limited, or Gemini fails validation/provider checks, deterministic commentary is retained. Ask classifies the question into an approved statistic and returns deterministic verified facts derived from a consistent seq snapshot. Gemini can select an approved fact key but cannot author numbers or execute SQL. Unsupported questions return a refusal. Rate-limited chat uses deterministic abuse checks plus Gemini classification; rejected content never enters storage or broadcasts. The innings summary starts with three deterministic verified highlights; when Gemini is configured, an asynchronous AI task selects three distinct highlights from approved verified facts.

All Gemini requests use a PostgreSQL-backed shared limiter, so API replicas share per-minute and daily request counts. Background commentary and summaries cannot consume the configured reserve for interactive chat moderation and Q&A. Defaults are 5 requests/minute, 20 requests/day, with 1 request/minute and 6 requests/day reserved for interactive requests. The daily bucket resets at midnight Pacific time. Configure `GEMINI_RPM_LIMIT`, `GEMINI_DAILY_REQUEST_LIMIT`, `GEMINI_RESERVED_RPM`, and `GEMINI_RESERVED_DAILY_REQUESTS` on every deployment from the active model/project limits shown in Google AI Studio; free-tier quotas vary by model and project. A provider HTTP 429 honors Google `RetryInfo` through shared cooldown state and at most one short retry; all other affected commentary falls back without blocking match delivery.

For production, set `GEMINI_API_KEY` and `GEMINI_MODEL` as server environment variables (on Render: the service's **Environment** settings), then redeploy. The code defaults to `gemini-2.5-flash-lite` when `GEMINI_MODEL` is omitted, but the selected model must be enabled for the key. `/api/health` does not test Gemini. Check fresh deliveries with `GET /api/matches/demo/balls?since=<seq>`: `commentarySource` should become `ai` when generation succeeds. Existing fallback commentary is not regenerated retroactively. If new balls remain `fallback`, inspect Render logs for `Commentary batch used deterministic fallback`, then verify the key, model name/access, configured caps, quota and billing. Production chat fails closed (HTTP 503) when Gemini moderation is unavailable.

## API contract

| Method | Endpoint | Authorization / body |
|---|---|---|
| GET | /api/health | public |
| POST | /api/auth/signup | email,password,name; optional countryCode (ISO alpha-2; defaults to IN) |
| POST | /api/auth/login | email,password |
| GET | /api/profile | Bearer; returns the authenticated user and saved countryCode |
| PUT | /api/profile | Bearer; countryCode |
| GET | /api/matches | public |
| GET | /api/matches/:id | public |
| GET | /api/matches/:id/balls?since=0 | public; sorted strictly after seq |
| POST | /api/matches/:id/predictions | Bearer; innings,over,bucket |
| GET | /api/matches/:id/predictions/me | Bearer |
| GET | /api/matches/:id/leaderboard | public |
| GET | /api/matches/:id/chat | public |
| POST | /api/matches/:id/chat | Bearer; text |
| POST | /api/matches/:id/ask | question |
| POST | /api/matches/:id/simulate | Admin Bearer |

Native WebSocket `/ws?matchId=demo&since=0`: ball events have integer seq; commentary uses ballSeq; non-ball types chat, prediction_result, leaderboard and innings_summary do not advance the cursor.

## Tests

```bash
npm run typecheck
npm test
npm run test:contract
npm run test:load
npm run build
```

Recorded in this managed environment: nine engine and live-discovery unit tests passed; contract suite passed health, auth, RBAC, match discovery, duplicate predictions, moderation, persistence, grounded Q&A, simulate and replay. 50 concurrent WS clients, 400 received events, ten reconnects, zero sequence errors and identical final seq 9. Measured p95 across all delivery and replay samples was 394 ms in the latest single-instance run. These runs used a single server with in-memory PGlite and no Gemini credentials. The container could not run Docker or browser preview; cross-instance production performance, real Gemini calls and browser UX need live verification.

## Scope and limitations

- Responsive original UI with dark theme, live view, scorecard, predictions, leaderboard, chat, stats assistant, profile and minimal admin simulation page.
- PWA manifest and offline last-score storage, service worker and voice input on compatible browsers; wicket notifications support tab alerts and optional authenticated background Web Push with configured VAPID keys.
- Simulated T20 includes basic extras, strike rotation and basic wicket outcomes; advanced dismissal/no-ball combinations, free hits, batting/bowling restrictions and rain rules are not modeled.
- Need an always-on hosting deployment and Gemini key to evaluate production AI, API and multi-client behavior. There is no official sports feed.
- Not all originally proposed libraries/tooling are included (Prisma, shadcn/ui, TanStack Query, Swagger, Playwright, k6). The executable unit/contract/load tests use Node test, fetch and ws instead.
- Redis cross-instance configuration is included but not verified here. Outbox delivery is at-least-once; ball seq and chat IDs permit deduplication. For 100,000 fans optimize to a shared per-hub replay cache, per-match partitions, sharded Redis Pub/Sub, durable worker leases/stream cursors, staggered reconnects, bandwidth measurements, backpressure, DB partitioning, and additional fanout servers. No 100k support claim.

## Watch Cricket and official live discovery

The Watch page is a region-aware directory of official live-match, broadcaster, scheduled-match, and replay links. All match video links open on the listed external provider; Krikbuzz does not embed or redistribute broadcasts. A separate simulated demo is clearly labeled and is not synchronized with real scores or video.

The **Watch** screen offers regional recommendations while **Live Scores** and **Matches** remain worldwide. The signup form requires an ISO 3166-1 alpha-2 country selection; for compatibility with API clients and the evaluation contract, `POST /api/auth/signup` accepts an omitted `countryCode` and defaults it to `IN`. Login returns the saved preference, and `GET/PUT /api/profile` lets an authenticated user view or update it. Existing accounts without a country are prompted after login. Guests get a locale-based suggestion and their Watch selection is remembered in the browser. Account country takes precedence over that local preference. The searchable country picker includes flags and supports territories.

Regional live links are only listed after YouTube confirms a public, embeddable live video from a configured official channel and its region restriction permits the selected country. This check is not a complete broadcast-rights database, and a channel’s presence in the regional directory does not guarantee match coverage. No free/subscription status or unavailable third-party broadcaster rights are inferred. Replays are shown only when their configured official channel, public/embeddable status, and regional availability are verified. Match scores are not filtered by viewing region.

The **Check for live matches** button calls `GET /api/video/live?region=GB` (any ISO alpha-2 code). Set a **server-side** `YOUTUBE_API_KEY` from a Google Cloud project with YouTube Data API v3 enabled. Optionally set `YOUTUBE_REGION` as the API default and `YOUTUBE_CHANNEL_IDS` as a comma-separated subset of the official IDs in `shared/video.ts`. Two bounded global searches (live and upcoming) per refresh are validated against the allowlist, public/embeddable status, broadcast timestamps, and country restrictions. Results are external links; discovery is not exhaustive and rights or restrictions may change. The API key is never sent to the browser. The demo match and real video coverage remain separate; real ball-by-ball scores require a licensed cricket data provider.

For a broadcast you own or are authorized to link to, set the server-side `YOUTUBE_LIVE_URL` to its YouTube watch/live URL, alongside `YOUTUBE_API_KEY`. The Watch page verifies that the video is public, embeddable, live or scheduled, and allowed in the viewer’s selected region before presenting an external link. The configured stream takes precedence over channel discovery; an offline, ended, private, non-embeddable, or region-blocked video is never labeled live. Set the same variable as a Worker secret for the hosted Site. This links to YouTube; it does not ingest an OBS feed or grant broadcast rights.

The hosted Site uses `npm run build:site` (Worker serving the React assets and discovery API). The local Express production build still uses `npm run build`; the hosted build preserves the local `dist/index.html` and assets. The hosted site's simulator remains browser-local; the full API and WebSocket backend must run on an always-on server as described above. The public video page does not expose fake live scores.

### Reconnect walkthrough

Run the full Express server, then navigate to **Demo match** and use **Test reconnect**. The app disconnects its socket for 8 seconds while the simulator continues; it then reconnects using the last applied sequence and displays the new sequence after replay. The hosted browser-local demo cannot test WebSocket reconnection; use the full backend and the automated 50-client test for that.

### Additional optional AI/push features

- Completed innings highlights are persisted immediately as verified fallback facts. With a Gemini key, an asynchronous AI task chooses three distinct verified facts, persists the result and broadcasts the updated summary. Reopening the page retrieves stored summaries.
- To enable true background Web Push, generate a VAPID key pair with `npx web-push generate-vapid-keys`, configure `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` in the full backend, and sign in. The header wicket notification toggle offers background push when configured, otherwise it uses tab-only notifications. Use HTTPS (localhost is supported for development); the browser must grant permission. Server push subscriptions are stored and deliveries are deduplicated by ball sequence.
- Add provider keys only as environment variables or hosted runtime secrets. The demo and archived match links remain usable without them. Live rights, real API quota, production Gemini and device push delivery are provider-dependent and require configured end-to-end verification.

Official replay sources: https://www.youtube.com/watch?v=RCPa8gsowXc, https://www.youtube.com/watch?v=Txq8RoclyKM, https://www.youtube.com/watch?v=A_KBu8q4iOY, https://www.youtube.com/watch?v=sfSTPpVpExo, https://www.youtube.com/watch?v=2rM0xxFvPHc, https://www.youtube.com/watch?v=PJutG613i7E.

## Native real match scores (production)
Krikbuzz displays its own match cards and internal scorecard dialog rather than sending fans to another score website. The primary data source is the documented [SportScore cricket API](https://sportscore.com/developers/cricket-api/); no key is required. The visible “Powered by SportScore” attribution is retained on the live page, Match scorecards, and watch sidebar, as required by the [API terms](https://sportscore.com/developers/terms/).

- GET /api/real-matches : merges the global in-progress match list with the current UTC fixture date, deduplicating by fixture slug and start time. A date parameter queries a single UTC fixture date (31 days back, 14 days forward). Match start times are displayed locally.
- GET /api/real-match-detail?id=... : fetched only after a fan opens a match's internal scorecard page. It verifies that slug **and exact scheduled start** match the chosen fixture (pairing slugs can be reused), then returns only supported score, batting, bowling, delivery, toss, playing-XI and partnership fields when available. It does not relay raw provider responses, betting information or arbitrary URLs.
- Requests identify Krikbuzz, cache lists for 60 seconds and SportScore details for 30 seconds, share concurrent fetches, label delayed/stale data, and cap date ranges. The provider updates lists every 60 seconds and match details every 30 seconds; no sub-second guarantee is implied. The free service has a rate limit and no SLA; high-traffic deployments should obtain a provider plan.
- Homepage match cards are compact: status, format, competition, teams, reported scores, match status/time and prominent **View Scorecard** and **Watch** actions. They do not load player scorecards, tables or commentary. **View Scorecard** opens an internal page with Live, Scorecard, Commentary, Statistics, Match Info and Ask match tabs; it retains Watch options and back navigation. Detailed data is loaded on opening and refreshed every 30 seconds.
- SportScore does not supply ball-by-ball events, current-player markers, toss, partnerships or lineups for every match. The detail page labels unavailable fields rather than guessing or simulating them. Ball events are shown only when the provider returns a valid delivery list; summary scores and player figures can update at different times.
- CricketData.org is an optional, server-only supplement; normal browsing does not require a key. Set `CRICKET_API_KEY` in `.env` or as a hosted Worker secret (never a `VITE_*` variable). SportScore remains primary: CricketData's `currentMatches` list is used as the home-feed fallback only when SportScore is unavailable, and its `match_info` endpoint is considered when a fan opens a scorecard whose SportScore data is missing venue, toss or innings summary. A supplement is merged only for one uniquely matched fixture with the same two teams, supported format, start time within 15 minutes and no known competition mismatch. SportScore score snapshots are never replaced by CricketData.
- The optional client uses the official [CricketData API documentation](https://cricketdata.org/how-to-use-cricket-data-api.aspx): `currentMatches` and `match_info` only. It caches and deduplicates requests, refreshes the fallback list every six hours by default (minimum one hour), caches successful match info for six hours, and enforces a maximum 100 calls per UTC day while honoring the smaller upstream `hitsLimit` and reported `hitsToday`. The scorecard displays the supplement outcome and remaining quota when available. Quota accounting is process-local and reconciled with the provider's reported usage; deployments running independent server/Worker isolates need a shared atomic quota ledger to guarantee one global 100-call budget.
- CricketData documents ball-by-ball, detailed Fantasy scorecard and squad endpoints as paid-plan features ([Fantasy API documentation](https://cricketdata.org/how-to-use-fantasy-cricket-api.aspx)). This free integration deliberately does not call those endpoints. If SportScore also omits a delivery list or player statistics, the scorecard states that the data is unavailable; it never infers or fabricates deliveries, commentary, lineups or figures.
- The developer simulator remains a distinct feature for the evaluation contract. Real scores aren't simulated ball events, and player stats/ball-by-ball are not invented when absent.
- The Watch screen uses the same native score feed and retains official stream discovery (optional YOUTUBE_API_KEY), rights-holder links, and archived video fallback. Scores and video need not be synchronized.
- In the date-based Matches view, **Live now** switches to the current aggregated live feed and hides fixture-date controls; other filters continue to use the selected date. Opening Watch from a scorecard preserves the viewer's selected region rather than deriving it from the teams.

### Watching without the YouTube Data API key

The Watch page provides external links to official channels and regional broadcaster services even when automatic stream discovery is unconfigured. Channel links are explicitly not claims that a live match is available. Automatic discovery of public YouTube video IDs and country restrictions needs `YOUTUBE_API_KEY`; configured live streams are also shown as external links, never embedded. Scheduled fixtures link to the official channel and rights-holder announcement; replays link to the source YouTube video. Paywalled or restricted broadcasts remain on the rights holder's service.
