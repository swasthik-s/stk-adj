# STOX ERP — security model

This document states what is enforced today. Anything not listed is absent.

## Node identity

- A node has an id, a kind and a name from its environment.
- All nodes in one network share `STOX_MESH_KEY`. The key still signs the
  envelope, so a relay cannot change the business event.
- A cluster CA signs one Ed25519 key pair and certificate per node. A peer
  request is signed with the node key, and the receiver checks the CA, the
  certificate end date and `revoked.txt` before it reads the body.
- A request without a certificate falls back to the shared key, so an older
  LAN install keeps working. This is a compatibility path, not the target setup.

## Peer authorization

- A receiver accepts a request only from a node in `STOX_PEERS`.
- `mesh_peers` can also limit the entities and event types a peer may send.
- A node outside the list gets 403 and the attempt is stored in `mesh_rejects`.
- A relay forwards only to a destination in its own peer list.

## Request protection

- A certificate request signs node id, path, time and body hash with the node
  Ed25519 key. A key request uses HMAC-SHA256 with the cluster key.
- Five-minute window; older or future requests are refused.
- Body size limit: 500 envelopes per batch.
- TLS is built: `STOX_TLS=1` refuses an `http://` peer URL, the client trusts
  only `ca.pem`, and uvicorn serves with `STOX_TLS_CERT` and `STOX_TLS_KEY`.
  TLS is off until an operator turns it on.

## Database credentials

- The node database address is read from the environment and shown masked.
- The Supabase connection string stays in `~/.stk-adj/database.json`, outside
  the browser and outside the repository.
- No service-role key is used in the frontend.

## Not built

| Control | State |
| --- | --- |
| Per-user login on a node | Writes need a signed-in user; reads are still open to any client that reaches the API |
| Role-based scopes and PostgreSQL RLS | Absent |
| Certificate issue and revocation | Built (`scripts/make_node_identity.py`, Node & sync screen); renewal is manual: revoke and issue a new certificate |
| Compromised-node isolation beyond removing the peer | Partial: remove the peer id and rotate the cluster key |
| Encryption at rest | Absent |
| Encrypted backup | Absent |
| Offline permission cache | Absent |
