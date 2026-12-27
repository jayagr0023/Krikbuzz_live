# Krikbuzz Live architecture

This document describes the current implementation, not a target-state design. Real cricket feeds and the developer simulator are separate systems: real scores come from third-party providers, while only the `demo` match generates synthetic ball events.

## System overview

```mermaid
flowchart LR
  Browser[React client]
  Nginx[Nginx reverse proxy<br/>Docker Compose example]
  API1[Express API + WebSocket<br/>instance 1]
  API2[Express API + WebSocket<br/>instance 2]
  PG[(PostgreSQL<br/>authoritative state)]
  Redis[(Redis<br/>Pub/Sub + BullMQ)]
  Gemini[Google Gemini API]
  SportScore[SportScore cricket API]
  CricketData[CricketData.org API]
  YouTube[YouTube Data API]
  Worker[Optional hosted Worker<br/>static UI + read-only provider APIs]

  Browser -->|HTTP + WebSocket| Nginx
  Nginx --> API1
  Nginx --> API2
  API1 --> PG
  API2 --> PG
  API1 <-->|event fan-out| Redis
  API2 <-->|event fan-out| Redis
  API1 -->|jobs| Redis
  API2 -->|jobs| Redis
  API1 --> Gemini
  API2 --> Gemini
  API1 --> SportScore
  API2 --> SportScore
  API1 -. optional fallback/supplement .-> CricketData
  API2 -. optional fallback/supplement .-> CricketData
  API1 -. optional video discovery .-> YouTube
  API2 -. optional video discovery .-> YouTube
  Browser -->|optional limited viewer deployment| Worker
  Worker --> SportScore
  Worker -. optional .-> CricketData
  Worker -. optional .-> YouTube
```

The full Express app can serve the built React files and its own API/WebSocket. The separate `npm run build:site` output is a constrained Worker: it serves the UI and read-only real-match/video routes, but not the simulator API, account system, predictions, chat, or WebSockets.

## Frontend and backend

- **Frontend:** React 19, TypeScript, Vite, and CSS. Live-score/fixture views consume the real-match HTTP API. The developer simulator consumes `/api/matches/...` and `/ws` and is labelled separately. The Watch view filters official video/replay options by the selected country; it does not filter real score coverage.
- **Backend:** Node.js 24 and Express 5. `server/index.ts` owns authentication, match routes, the simulator tick, WebSocket upgrade/replay, outbox publishing, and optional BullMQ workers.
- **Validation:** Zod validates request bodies and structured Gemini responses. API errors are returned without exposing database rows or provider credentials.
- **Database:** `server/db.ts` creates/extends the schema on startup. PostgreSQL (`DATABASE_URL`) is the shared production database. Without it, the app uses persistent embedded PGlite at `PGLITE_PATH` (default `data/postgres`), suitable for local development and single-instance use.
- **WebSockets:** Native WebSocket protocol at `/ws?matchId=demo&since=<seq>`. It carries simulator events only; real-match provider scores are fetched over HTTP.

## Database schema and relationships

The schema is declared as idempotent DDL in `server/db.ts`; PostgreSQL schema setup takes a PostgreSQL advisory lock (PGlite executes the DDL locally).

```mermaid
erDiagram
  USERS ||--o{ PREDICTIONS : makes
  MATCHES ||--o{ PREDICTIONS : receives
  MATCHES ||--o{ BALLS : sequences
  MATCHES ||--o{ CHAT : contains
  USERS ||--o{ CHAT : writes
  BALLS ||--o| COMMENTARY : receives
  USERS ||--o{ PUSH_SUBSCRIPTIONS : owns
  PUSH_SUBSCRIPTIONS ||--o{ PUSH_DELIVERY : deduplicates
```

| Table | Key fields and purpose |
|---|---|
| `users` | `id` primary key; unique email; name; bcrypt password hash; `fan`/`admin` role; nullable ISO alpha-2 `country_code` for legacy accounts. |
| `matches` | Match ID, monotonically increasing `seq`, current authoritative score JSON, and update timestamp. The server seeds `demo`. |
| `balls` | Immutable event and score snapshots keyed by `(match_id, seq)`; `match_id` references `matches`. Indexed by match/innings/over. |
| `predictions` | Fan choice and settlement keyed by `(user_id, match_id, innings, over_no)`; references user and match. |
| `chat` | Approved chat message, author, match, content, and timestamp; references user and match. |
| `commentary` | Selected commentary keyed by `(match_id, seq)` and foreign-keyed to `balls`; stores text and `ai`/`fallback` source. |
| `summaries` | Verified highlight JSON and source keyed by `(match_id, innings)`. The current DDL does not declare a foreign key. |
| `outbox` | Durable event JSON plus publication state; events are at-least-once and may be delivered more than once. |
| `push_subscriptions` | Endpoint, user, and validated subscription JSON; deleting the user cascades to subscriptions. |
| `push_delivery` | `(endpoint, seq)` claim prevents duplicate wicket push attempts for a subscription; endpoint references `push_subscriptions`. |
| `gemini_quota_usage` | Shared per-minute and Pacific-calendar-day request counters. |
| `gemini_quota_state` | Singleton shared provider cooldown (`retry_until`) for Gemini rate-limit responses. |

`outbox` is intentionally polymorphic and has no event-specific foreign key. The summary table also currently lacks a match foreign key.

## Ball simulator, sequencing, and reconnect/replay

1. The simulator calls `tick()` on a short interval. `SIMULATOR_INTERVAL_MS` (default `2500`) is the minimum normal delivery spacing; it is checked against the persisted match update time. An in-process guard prevents overlapping ticks in one API process.
2. A database transaction locks the `demo` match row, calculates the next ball from the saved score, assigns `seq = previous seq + 1`, inserts the immutable `balls` row, updates the match snapshot, and records the event in `outbox`.
3. The outbox flusher publishes stored events. Each process broadcasts locally; with Redis enabled, it also publishes to `krikbuzz:demo`, and other instances relay the event to their connected clients. Outbox rows remain pending if publication fails, so clients must tolerate duplicates.
4. The client tracks the highest applied ball sequence, drops duplicate/old balls, and reconnects with its last cursor. It uses jittered exponential reconnect delay and REST recovery for sequence gaps.
5. On a WebSocket connection, the server installs the client as replaying, buffers incoming live balls, queries persisted balls after the cursor, and drains only contiguous sequence values before switching to live delivery. A periodic database-watermark reconciliation (about every 850 ms) replays missed rows.

Ball sequence is authoritative; commentary updates, chat, predictions, leaderboard, and summary events do not increment the ball cursor. Slow sockets are closed when the buffered write amount exceeds 1 MiB. Heartbeats run every 15 seconds. The client can additionally query `GET /api/matches/demo/balls?since=<seq>`.

## Prediction locking, settlement, and leaderboard

- Predictions identify an innings and one-based over, with one of three run buckets: `0-5`, `6-10`, or `11+`.
- `nextPrediction()` calculates the currently open target. Once an over has a delivery attempt, the following over is the target; before the first attempt of a new over, that over remains open. The API validates the requested innings/over against that value.
- Prediction creation and simulator delivery use database transactions and the same match-row lock. A primary-key constraint additionally permits only one prediction for a user/match/innings/over.
- At over or innings completion, pending predictions are settled against the actual over total, including extras: exact bucket earns 10 points, an adjacent bucket earns 3, otherwise 0. Unstarted overs are removed when an innings ends.
- The leaderboard aggregates settled points, exact hits, and prediction count by user. It is broadcast when an over or innings completes.

## Gemini integration and safety

Gemini is used for the **simulated demo**, not for real provider match commentary.

- **Commentary:** deterministic local options are generated from each simulated ball. The event, score update, and WebSocket fan-out do not wait for Gemini. A per-process batcher targets five balls (supports four to six) and makes one asynchronous structured-JSON request; incomplete tails under four use deterministic fallback. Gemini returns only a sequence ID and a choice between two verified local lines per ball. Zod checks the response and exact sequence coverage before persistence/broadcast.
- **Q&A:** Gemini selects an approved fact key; the numeric/text answer comes from persisted simulator facts. If Gemini is unavailable, the server answers from deterministic facts/refusal logic.
- **Chat moderation:** deterministic prohibited-text checks run first. In production, a Gemini moderation failure returns HTTP 503 rather than accepting an unmoderated message.
- **Innings summary:** starts with deterministic verified facts; an asynchronous Gemini request may choose three distinct keys from the approved fact list.
- **Rate limits:** a PostgreSQL-backed shared limiter enforces configured RPM and daily request caps across API replicas. Defaults are 5 requests/minute and 20/day, with 1/minute and 6/day held for interactive chat/Q&A. The daily bucket resets at midnight Pacific time. These are configuration defaults, not guaranteed provider quotas; set `GEMINI_RPM_LIMIT`, `GEMINI_DAILY_REQUEST_LIMIT`, `GEMINI_RESERVED_RPM`, and `GEMINI_RESERVED_DAILY_REQUESTS` to match the actual model/project limits.
- **429 handling:** `RetryInfo` and `Retry-After` are parsed and a shared cooldown is persisted. At most one short retry is made; unavailable/quota-limited commentary falls back deterministically. API calls use a 15-second timeout and disable SDK automatic retry loops.

Without `GEMINI_API_KEY`, deterministic simulator commentary and Q&A remain available. Production chat fails closed if moderation cannot run.

## Real cricket data and caching

Real matches do not pass through the simulator tables or Gemini commentary pipeline.

### SportScore primary provider

- `GET /api/real-matches` aggregates the global live list and current UTC fixture list. `?date=YYYY-MM-DD` requests a validated date within the supported range.
- `GET /api/real-match-detail?id=...` runs only after a match details page is opened. The server validates the provider slug and scheduled start time and returns normalized supported fields instead of raw provider payloads.
- In-process requests are cached/deduplicated: score lists for about 60 seconds and details for about 30 seconds. Feed failures can retain last-known data as stale.
- SportScore coverage is not complete. Ball-by-ball events, player stats, partnerships, toss, and lineups appear only if the provider supplies valid data for that fixture.

### CricketData.org supplementary provider

- `CRICKET_API_KEY` is optional and server-side only. SportScore remains primary. CricketData `currentMatches` is used as a fallback for the default home feed only if SportScore is unavailable; `match_info` may supplement missing match details after a user opens the scorecard.
- Cross-provider data is merged only for one confident candidate with the same teams, supported format, start time within 15 minutes, and no known competition mismatch. SportScore scores are never replaced with CricketData totals.
- The free integration calls only `currentMatches` and `match_info`. It does not call paid-plan Fantasy ball-by-ball/scorecard/squad endpoints, and it does not invent missing deliveries.
- Application defaults are six hours for the fallback list and six hours for successful match info (errors are cached for one hour). `CRICKET_REFRESH_SECONDS` can change the list interval, with a one-hour minimum. Docker Compose passes a 20-minute override unless changed in `.env`.
- A process-local ledger caps CricketData use at 100 requests per UTC day and honors reported `hitsToday`/`hitsLimit`. This is not a globally atomic quota across independent Worker isolates or separate API processes; use a shared quota ledger before relying on one global 100-call budget.

### Commentary tab behavior for real matches

If verified delivery rows exist, the details page shows only the provider-supplied delivery positions, outcomes, and any supplied commentary text. If not, it shows **Live Match Updates** when it observes score/over changes between provider snapshots while the page is open. Those entries are timestamped with the local observation time and explicitly are not ball-by-ball commentary. No delivery, player action, or additional statistic is inferred. A score snapshot alone is not a complete event timeline.

## Watch and video discovery

The Watch page is region-aware, while match scores remain worldwide. It can show official channel/broadcaster links, verified live or scheduled YouTube videos, and verified replays. Automatic YouTube discovery uses a server-side `YOUTUBE_API_KEY`, an allowlist of official channels, and YouTube API checks for public/embeddable status, actual/scheduled broadcast metadata, and regional restrictions. Searches are bounded and cached; there is no complete broadcast-rights database, so availability is not guaranteed. A channel/broadcaster link is not itself proof of a match-specific live stream. The app does not ingest or redistribute broadcasts.

## Authentication and security

- Passwords are hashed with bcrypt. Signup requires a name and password; API `countryCode` is optional and defaults to `IN` for compatibility, while the UI requires a country selection. Legacy profiles may still have a null country.
- JWT bearer tokens contain the user ID and expire after seven days. `JWT_SECRET` is mandatory in production; an ephemeral secret is used only when developing without one.
- Roles are `fan` and `admin`; the simulation control endpoint checks for an admin. User responses omit password hashes.
- Zod validates request shapes and ISO country codes. SQL statements use parameters. Request bodies are limited to 32 KiB.
- Helmet security headers are enabled; CORS is restricted to `CLIENT_URL` when configured. Set it for the public UI origin, especially when frontend/API origins differ. The WebSocket upgrade also checks the configured origin.
- Signup, login, chat, and Q&A have request limits. With Redis, these limits are shared through Redis; without Redis, the in-memory limiter is per process and is not a multi-replica control.
- Provider keys stay in server/Worker environment variables. Do not expose keys through frontend `VITE_*` variables or commit populated `.env` files.
- The example Nginx configuration is HTTP-only. Production deployments must terminate TLS at a trusted ingress/proxy.

## Redis scaling strategy and limitations

With `REDIS_URL`, API processes use Redis Pub/Sub for cross-instance WebSocket fan-out and BullMQ for asynchronous commentary, innings summary, and push jobs. Without Redis, the single-instance process handles those jobs directly; persisted ball rows and reconnect replay remain authoritative.

PostgreSQL remains the source of truth for sequence, scores, predictions, outbox, commentary, and Gemini quotas. Redis messages are ephemeral; the reconnect/reconciliation path reads PostgreSQL. When using `DATABASE_URL`, all `db.tx()` transactions currently take the same PostgreSQL advisory transaction lock (`812403`), in addition to table/row locks. This simplifies cross-instance correctness but serializes unrelated transactions and will limit throughput.

Other current limits:

- The included 50-client load test is a single-instance local test, not a multi-node capacity guarantee.
- Real-match/video caches are partly process-local; hosted Worker cache behavior is isolate/host dependent. CricketData's process-local counter cannot guarantee a single global quota across isolated deployments.
- The backend has VAPID subscription and delivery code, but no working service worker is included; the current UI falls back to tab-only notifications.
- Outbox delivery is at-least-once. Clients must deduplicate repeated event IDs/sequences.
- The two-backend Docker Compose setup is an example, not a production-ready public platform: it has no TLS configuration, deployment automation, or verified failover/capacity settings.
- The hosted Worker intentionally does not implement the persistent simulator/auth/WebSocket routes.

Before scaling further, narrow the database transaction lock, move process-local caches and free-provider quota accounting into shared atomic storage, and run representative multi-instance load and reconnect tests.
