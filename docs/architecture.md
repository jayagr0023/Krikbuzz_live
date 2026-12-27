# Technical walkthrough

**Why native WebSocket?** A standard /ws URL works with external WebSocket clients without Socket.IO-specific framing. Every delivery has a permanent monotonic sequence number; HTTP replay and WS replay use the same database.

**Why PostgreSQL?** Transactions serialize prediction creation with ball delivery; unique primary keys prevent double predictions and sequence reuse. PostgreSQL is authoritative and Redis only accelerates ephemeral fan-out and rate limiting.

**AI statistics** are never model-authored. The model can choose a validated intent or one of two exact commentary strings; the numeric answer comes from the actual score and persisted balls.

**Operational failure**: Live score updates and storage do not require Gemini. Redis loss can delay low-latency broadcasts; the connection reconciliation path reads the database. Chat fails safely in production if moderation is unavailable. On restart the lock plus persistent state resumes the demo. Outbox rows remain pending until publication.

**Scale**: Measure socket memory, file descriptors, per-match bandwidth, backlog and replay load before claiming capacity; isolate the fan-out path from moderation and expensive requests. For broadcasts with many fans, reuse encoded frames and a shared replay buffer per shard.
