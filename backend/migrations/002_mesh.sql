-- 002_mesh.sql — distributed node tables for one STOX node.
--
-- Every statement is additive. This file is applied once per node database and
-- recorded in stox_migrations, the same way as 001_inventory_intelligence.sql.
-- The node's own transactions live in the existing tables. These six tables
-- hold the replication state only.

create table if not exists mesh_node (
  node_id text primary key,
  kind text not null,
  name text not null,
  created_at text not null
);

create table if not exists mesh_events (
  event_id text primary key,
  origin_node text not null,
  origin_seq integer not null,
  entity text not null,
  entity_id text,
  event_type text not null,
  occurred_at text not null,
  document_id text,
  document_version integer,
  payload text not null,
  payload_hash text not null,
  document_hash text,
  signature text not null,
  received_at text not null,
  received_from text
);

create unique index if not exists mesh_events_origin_seq
  on mesh_events (origin_node, origin_seq);
create index if not exists mesh_events_entity
  on mesh_events (entity, entity_id);
create index if not exists mesh_events_received
  on mesh_events (received_from, received_at);

create table if not exists mesh_inbox (
  event_id text primary key,
  origin_node text not null,
  received_at text not null,
  received_from text
);

create table if not exists mesh_outbox (
  event_id text not null,
  destination text not null,
  state text not null default 'pending',
  attempts integer not null default 0,
  last_error text,
  updated_at text not null,
  primary key (event_id, destination)
);

create index if not exists mesh_outbox_state
  on mesh_outbox (destination, state);

create table if not exists mesh_peers (
  peer_id text primary key,
  role text not null default 'outlet',
  entities text,
  types text,
  active integer not null default 1,
  outbound integer not null default 1,
  added_at text not null
);

create table if not exists mesh_rejects (
  id text primary key,
  event_id text,
  peer_id text,
  reason text not null,
  seen_at text not null
);
