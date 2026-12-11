"use client";

/** Types and actions for one STOX node. Nothing is shown unless the node answers. */

export type MeshPeer = {
  peer_id: string;
  role: string;
  active: boolean;
  outbound: boolean;
  entities: string[] | null;
  types: string[] | null;
  url: string | null;
};

export type MeshStatus = {
  configured: true;
  software: { software: string; schema: string };
  node: { node_id: string; kind: string; name: string; created_at: string } | null;
  database: string;
  url: string | null;
  peers: MeshPeer[];
  outbox: { destination: string; state: string; n: number }[];
  pending: number;
  events: { total: number; by_origin: Record<string, number> };
  freshness: {
    origin_node: string;
    events: number;
    last_event: string | null;
    last_received: string | null;
  }[];
  conflicts: { document_id: string; document_version: number; origins: string[] }[];
  rejects: { event_id: string | null; peer_id: string | null; reason: string; seen_at: string }[];
};

export type PushResult = {
  ok: boolean;
  acked: number;
  failed: string[];
  peers: Record<string, { ok: boolean; sent: number; acked: number; detail: string }>;
};

export type CatchUpResult = {
  ok: boolean;
  accepted: number;
  duplicate: number;
  offered: number;
};
