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
  USERS ||--o{ FAVORITES : follows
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
| `favorites` | Authenticated user's canonicalized `team_id` and display name; composite `(user_id,team_id)` primary key and user cascade deletion prevent duplicate rows and cross-account access. |
| `matches` | Match ID, monotonically increasing `seq`, current authoritative score JSON, and update timestamp. The server seeds `demo`. |
| `balls` | Immutable event and score snapshots keyed by `(match_id, seq)`; `match_id` references `matches`. Indexed by match/innings/over. |
| `predictions` | Fan choice and settlement keyed by `(user_id, match_id, innings, over_no)`; references user and match. |
| `chat` | Approved chat message, author, match, content, and timestamp; references user and match. |
| `commentary` | Selected commentary keyed by `(match_id, seq)` and foreign-keyed to `balls`; stores text and `ai`/`fallback` source. |
| `summaries` | Verified highlight JSON and source keyed by `(match_id, innings)`. The current DDL does not declare a foreign key. |
| `outbox` | Durable event JSON, publication state, and an expiring claim token/lease; crash after publish but before acknowledgement can still cause at-least-once delivery. |
| `push_subscriptions` | Endpoint, user, and validated subscription JSON; deleting the user cascades to subscriptions. |
| `push_delivery` | `(endpoint, match_id, event_type, seq)` claim prevents duplicate wicket/result push attempts for a subscription; endpoint references `push_subscriptions`. |
| `gemini_quota_usage` | Shared per-minute and Pacific-calendar-day request counters. |
| `gemini_quota_state` | Singleton shared provider cooldown (`retry_until`) for Gemini rate-limit responses. |

`outbox` is intentionally polymorphic and has no event-specific foreign key. The summary table also currently lacks a match foreign key.

## Ball simulator, sequencing, and reconnect/replay

1. The simulator calls `tick()` on a short interval. `SIMULATOR_INTERVAL_MS` (default `2500`) is the minimum normal delivery spacing; it is checked against the persisted match update time while holding the `demo` match row lock. The in-process guard additionally prevents overlapping ticks within one API process. The row lock/timestamp check makes periodic simulation authoritative across processes sharing PostgreSQL; manual admin simulation requests intentionally force a tick.
2. A database transaction locks the `demo` match row, calculates the next ball from the saved score, assigns `seq = previous seq + 1`, inserts the immutable `balls` row, updates the match snapshot, and records the event in `outbox`.
3. Outbox workers atomically claim unpublished rows with `FOR UPDATE SKIP LOCKED` and a 60-second lease. After publishing locally/through Redis and enqueueing optional BullMQ work, the worker acknowledges its claim. Failed workers release claims; a process crash expires the lease. A crash after publication but before acknowledgement can duplicate an event, so clients must tolerate at-least-once delivery.
4. The client bootstraps and resynchronizes from `GET /api/matches/demo/snapshot`, which returns the latest score watermark and at most 200 recent deliveries. It tracks the highest applied sequence, drops duplicate/old balls, and reconnects with jittered exponential delay.
5. On a WebSocket connection, the server installs the client as replaying and buffers incoming live balls. It replays contiguous persisted events only when the cursor is within 200 events of the current watermark; otherwise it emits `resync_required` and the client fetches a fresh bounded snapshot instead of replaying an unbounded history. Concurrent in-window replays with the same cursor share one in-flight database read. A periodic database-watermark reconciliation (about every 850 ms) fetches missed rows once for all behind clients, then drains each client's contiguous sequence buffer.
6. Graceful shutdown stops simulator/reconciliation timers, closes network clients, and waits for an active simulator transaction and outbox flush before draining workers and closing the database.

Ball sequence is authoritative; commentary updates, chat, predictions, leaderboard, and summary events do not increment the ball cursor. Slow sockets are closed when the buffered write amount exceeds 1 MiB. Heartbeats run every 15 seconds. The client can additionally query `GET /api/matches/demo/balls?since=<seq>`.

## Prediction locking, settlement, and leaderboard

- Predictions identify an innings and one-based over, with one of three run buckets: `0-5`, `6-10`, or `11+`.
- `nextPrediction()` calculates the currently open target. Once an over has a delivery attempt, the following over is the target; before the first attempt of a new over, that over remains open. The API validates the requested innings/over against that value.
- Prediction creation and simulator delivery use database transactions and the same match-row lock. A primary-key constraint additionally permits only one prediction for a user/match/innings/over.
- At over or innings completion, pending predictions are settled inside the ball transaction against the actual over total, including extras: exact bucket earns 10 points, an adjacent bucket earns 3, otherwise 0. The selection and update both require `points IS NULL`, making retries idempotent. Unstarted overs are removed when an innings ends.
- Prediction creation, history, chat, summaries, and leaderboard queries include the requested match ID. IDs are syntactically validated and currently only the persisted `demo` simulator is enabled; no other match routes are exposed until real match records have supported state transitions.
- The leaderboard aggregates settled points, exact hits, and prediction count by user. HTTP history and leaderboard reads use bounded `limit`/`offset`; chat supports a bounded page and stable `(created_at,id)` cursor. Leaderboards broadcast when an over or innings completes.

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

The Watch page is region-aware, while match scores remain worldwide. It can show official channel/broadcaster links, verified live or scheduled YouTube videos, and verified replays. Replay filtering includes text, team, category and format; results can be sorted by title, channel or format and paginated locally. If regional live videos exist but none can be confidently matched to a current fixture, the UI says so instead of reporting that no regional live streams exist. Automatic YouTube discovery uses a server-side `YOUTUBE_API_KEY`, an allowlist of official channels, and YouTube API checks for public/embeddable status, actual/scheduled broadcast metadata, and regional restrictions. Searches are bounded and cached; there is no complete broadcast-rights database, so availability is not guaranteed. A channel/broadcaster link is not itself proof of a match-specific live stream. The app does not ingest or redistribute broadcasts.

## Authentication and security

- Passwords are hashed with bcrypt. Signup requires a name and password; API `countryCode` is optional and defaults to `IN` for compatibility, while the UI requires a country selection. Legacy profiles may still have a null country.
- Favorite-team APIs require a valid Bearer token and derive ownership exclusively from the authenticated user; the API rejects client-supplied user IDs. The `(user_id,team_id)` primary key makes saves idempotent and favorites synchronize through PostgreSQL. Guest follow actions open the sign-in flow without changing favorite state.
- JWT bearer tokens contain the user ID and expire after seven days. `JWT_SECRET` is mandatory in production; an ephemeral secret is used only when developing without one.
- Roles are `fan` and `admin`; the simulation control endpoint checks for an admin. User responses omit password hashes.
- Zod validates request shapes and ISO country codes. SQL statements use parameters. Request bodies are limited to 32 KiB.
- All API routes except health have a 240-request/minute limit; signup, login, chat and Q&A have additional route-level limits. Redis shares limiter state across replicas; in-memory fallback is per-process.
- Helmet security headers are enabled; CORS is restricted to `CLIENT_URL` when configured. Set it for the public UI origin, especially when frontend/API origins differ. The WebSocket upgrade also checks the configured origin.
- Signup, login, chat, and Q&A have request limits. With Redis, these limits are shared through Redis; without Redis, the in-memory limiter is per process and is not a multi-replica control.
- Provider keys stay in server/Worker environment variables. Do not expose keys through frontend `VITE_*` variables or commit populated `.env` files.
- The example Nginx configuration is HTTP-only. Production deployments must terminate TLS at a trusted ingress/proxy.

## Redis scaling strategy and limitations

With `REDIS_URL`, API processes use Redis Pub/Sub for cross-instance WebSocket fan-out and BullMQ for asynchronous commentary, innings summary, and push jobs. Without Redis, the single-instance process handles those jobs directly; persisted ball rows and reconnect replay remain authoritative.

PostgreSQL remains the source of truth for sequence, scores, predictions, outbox, commentary, and Gemini quotas. Redis messages are ephemeral; the reconnect/reconciliation path reads PostgreSQL. Normal transactions rely on row locks and atomic upserts rather than a database-wide transaction lock. A PostgreSQL advisory transaction lock is retained only while applying startup schema DDL.

Other current limits:

- `npm run test:load:scale` measures 50, 100, 500 and 1,000 WebSocket clients on separate single-instance PGlite runs. In the latest Windows run all sizes had zero sequence errors and all reconnecting clients advanced after reconnection; final sequence lag was 0, 0, 6 and 15 deliveries, and replay-inclusive latency p95 was about 1.7s, 1.7s, 6.8s and 12.9s. Sampled working sets were about 402, 398, 429 and 489 MiB. These local measurements do not certify PostgreSQL/Redis multi-instance behavior or production capacity; the sequence lag at 500/1,000 clients is a real observed timeliness limitation.
- Real-match/video caches are partly process-local; hosted Worker cache behavior is isolate/host dependent. CricketData's process-local counter cannot guarantee a single global quota across isolated deployments.
- `public/sw.js` caches the static app shell for offline access, excludes API/WebSocket requests, and displays demo wicket/result push notifications when VAPID is configured and browser permission is granted. Mobile browser delivery has not been independently validated. The enabled preference is browser-local; category-specific account preferences and cross-device sync are not implemented. Real match-start/result alerts are not implemented because no background real-feed scheduler exists.
- Outbox delivery is at-least-once even with leases because publication and database acknowledgement cannot be one atomic transaction. Clients must deduplicate repeated event IDs/sequences.
- The two-backend Docker Compose setup is an example, not a production-ready public platform: it has no TLS configuration, deployment automation, or verified failover/capacity settings.
- The hosted Worker intentionally does not implement the persistent simulator/auth/WebSocket routes.

The real-match list supports status, format and text search plus account-backed favorite-team filters. Stable team IDs are currently derived from normalized provider names, not a universal provider team identifier; provider aliases or future naming changes can therefore split a team's favorite. Provider feeds do not consistently expose player profiles, recent form or head-to-head data; those remain unavailable rather than inferred. There is no free-form pre-match/post-match AI analysis yet; current Gemini work is constrained to verified demo commentary, Q&A and innings summaries.

Before scaling further, move process-local caches and free-provider quota accounting into shared atomic storage, and run representative multi-instance PostgreSQL/Redis failure and reconnect tests. The local scale measurements above are not production capacity claims.
