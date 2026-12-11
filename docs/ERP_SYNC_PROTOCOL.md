# STOX ERP — sync protocol

## Envelope

```json
{
  "event_id": "OUT-001:41",
  "origin_node": "OUT-001",
  "origin_seq": 41,
  "entity": "stock",
  "entity_id": "IT-001",
  "event_type": "GRN",
  "occurred_at": "2026-12-11T09:15:22.311Z",
  "document_id": "GRN-4471",
  "document_version": 1,
  "payload": { "qty": 10 },
  "software": "mesh-1",
  "signature": "hmac-sha256 over canonical body"
}
```

The canonical body is JSON with sorted keys and no spaces. `event_id` is
`<origin>:<sequence>`, and `(origin_node, origin_seq)` is unique. The event
carries its own occurrence time; a receiver never replaces it.

## Request authentication

| Header | Value |
| --- | --- |
| `x-stox-node` | Sender node id |
| `x-stox-at` | ISO 8601 UTC time |
| `x-stox-signature` | HMAC-SHA256 of `{node, path, at, body}` |

Refusals: 401 for a missing, wrong or old (> 5 minutes) signature; 403 for a
node that is not in `STOX_PEERS`; 409 when the node has no settings; 413 for
more than 500 envelopes in one batch.

## Local append

1. The business write and the event write are in one transaction.
2. One `mesh_outbox` row is created per outbound peer with state `pending`.
3. Nothing is sent inside that transaction.

## Delivery

1. Sender reads pending rows for one destination and builds envelopes.
2. Sender posts them to the destination `/api/mesh/inbound`, or to a relay with
   `destination` set.
3. Receiver checks the request signature, the peer list, each envelope
   signature and each peer permission (entity and event type).
4. Receiver writes the event and the inbox row in one transaction, then returns
   the ack for each envelope.
5. Sender marks exactly those events `acked` for that destination.

A duplicate returns `duplicate` and writes nothing. An event acked by one peer
stays pending for the others.

## Relay

A relay verifies the request, checks that the destination is its own peer, and
forwards the same signed envelopes. It writes no event and cannot change a
payload, because the envelope signature no longer matches.

## Recovery

`POST /api/mesh/catch-up` sends this node's highest sequence per origin to a
peer. The peer returns later events. The receiver applies them through the same
`receive` path, so duplicates are counted, not applied twice.

## Conflicts

Two events with the same `document_id` and `document_version` but a different
document hash are reported by `conflicts()`. Both are kept. An authorized user
decides. There is no last-write-wins.

## Versioning

`software` states the event schema (`mesh-1`). A node refuses an envelope it
cannot verify. Unknown event types stay in the outbox and appear as a refusal.
Schema compatibility policy and node version registry are not built yet.
