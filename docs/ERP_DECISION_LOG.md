# STOX ERP — decision log

| # | Decision | Reason |
| --- | --- | --- |
| 1 | Extend STOX in place; keep the Next.js, FastAPI and Supabase stack | The brief forbids a rebuild, and the existing modules and data must keep working |
| 2 | New tables use the `public` schema with a `stox_` or `mesh_` prefix | Additive, easy to find, no clash with existing tables |
| 3 | Master data reuses `products`, `product_identifiers`, `outlets` | No duplicate master |
| 4 | The agent writes `stox_movements`, `stox_stock_snapshots`, `stox_branch_prices`, `stox_ingest_runs`; STOX writes runs and findings | Keeps external source data separate from STOX conclusions |
| 5 | Only nine verified movement types count toward expected stock; anything else goes to data quality | A wrong sign would create a false discrepancy |
| 6 | Engine speaks one SQL dialect: `?` placeholders converted to `%s`, `text` timestamps, `on conflict` upserts | The same code runs on SQLite in tests and PostgreSQL in production |
| 7 | Acceptance uses separate SQLite databases in one process when no PostgreSQL server exists | Proves separate stores and the full flow; the PostgreSQL path stays unproven and is labelled so |
| 8 | Event signature is HMAC-SHA256 over the canonical envelope with a shared cluster key | A relay can verify without re-signing, and without a certificate authority |
| 9 | Ack only after the receiver commits | A crash before commit leaves the event pending for retry |
| 10 | Outbox row per event and destination | A single "sent" flag would hide a missing head-office copy |
| 11 | Conflicts are reported, never merged | Financial and stock documents must not be silently overwritten |
| 12 | Node identity comes from environment settings, not a database row only | A node knows who it is before it touches any database |
| 13 | Peer request signature covers node, path, time and body hash | Stops replay to another route and tampering in transit |
| 14 | The Node & sync screen shows nothing when the node is unconfigured | No dummy values; the screen names the missing keys |
| 15 | Documentation states unbuilt parts as gaps | A claim without a run is not evidence |
