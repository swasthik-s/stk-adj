"""
mesh_http_acceptance.py — prove the node transport over real HTTP.

This starts three separate FastAPI processes, each with its own SQLite node
database, and talks to them only over HTTP on 127.0.0.1:

  A      outlet, port 8111
  B      outlet, port 8112
  R      relay,  port 8113

It then checks:

  1. A signed envelope reaches B and B commits it.
  2. Delivery is tracked per destination: B has it, R is still pending.
  3. The relay forwards the same signed envelope to B. No new event is written.
  4. A request without a node signature is refused with 401.
  5. A node that is not in the peer list is refused with 403.
  6. Catch-up returns the duplicate count and applies nothing twice.
  7. Two different documents with the same id and version are reported as a
     conflict and neither is overwritten.

    python scripts/mesh_http_acceptance.py

Exit code 0 means every check passed.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KEY = "http-acceptance-key"
PORTS = {"A": 8111, "B": 8112, "R": 8113}

checks: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, evidence: str) -> None:
    checks.append((name, ok, evidence))
    print(f"{'PASS' if ok else 'FAIL'}  {name}\n      {evidence}")


def call(port: int, path: str, body: dict | None = None, headers: dict | None = None,
         method: str | None = None) -> tuple[int, dict]:
    data = None if body is None else json.dumps(body).encode("utf-8")
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}{path}",
        data=data,
        headers={"content-type": "application/json", **(headers or {})},
        method=method or ("POST" if data is not None else "GET"),
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return response.status, json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8")
        try:
            return exc.code, json.loads(raw)
        except json.JSONDecodeError:
            return exc.code, {"detail": raw}


def sign(node_id: str, key: str, path: str, body: bytes) -> dict[str, str]:
    sys.path.insert(0, str(ROOT))
    from backend.core.mesh_http import request_headers

    return request_headers(node_id, key, path, body)


def wait_for(port: int, seconds: float = 40) -> bool:
    deadline = time.time() + seconds
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/openapi.json", timeout=2):
                return True
        except Exception:
            time.sleep(0.4)
    return False


def start(node_id: str, kind: str, folder: Path, peers: list[dict]) -> subprocess.Popen:
    env = {
        **os.environ,
        "STOX_NODE_ID": node_id,
        "STOX_NODE_KIND": kind,
        "STOX_NODE_NAME": f"{node_id} acceptance node",
        "STOX_NODE_DATABASE": str(folder / f"{node_id}.db"),
        "STOX_MESH_KEY": KEY,
        "STOX_NODE_URL": f"http://127.0.0.1:{PORTS[node_id]}",
        "STOX_PEERS": json.dumps(peers),
        "PYTHONUNBUFFERED": "1",
    }
    return subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "backend.index:app",
         "--host", "127.0.0.1", "--port", str(PORTS[node_id]), "--log-level", "warning"],
        cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
    )


def main() -> int:
    folder = Path(tempfile.mkdtemp(prefix="stox-http-"))
    processes: list[subprocess.Popen] = []
    try:
        peers = {
            "A": [{"id": "B", "url": f"http://127.0.0.1:{PORTS['B']}"},
                  {"id": "R", "url": f"http://127.0.0.1:{PORTS['R']}"}],
            "B": [{"id": "A", "url": f"http://127.0.0.1:{PORTS['A']}"},
                  {"id": "R", "url": f"http://127.0.0.1:{PORTS['R']}"}],
            "R": [{"id": "A", "url": f"http://127.0.0.1:{PORTS['A']}"},
                  {"id": "B", "url": f"http://127.0.0.1:{PORTS['B']}"}],
        }
        for node_id, kind in (("A", "outlet"), ("B", "outlet"), ("R", "relay")):
            processes.append(start(node_id, kind, folder, peers[node_id]))
        for node_id in PORTS:
            if not wait_for(PORTS[node_id]):
                raise RuntimeError(f"node {node_id} did not start")

        # 1. Direct delivery.
        status, body = call(PORTS["A"], "/api/mesh/append", {
            "entity": "stock", "entity_id": "IT-001", "event_type": "GRN",
            "payload": {"qty": 10}, "document_id": "GRN-1", "document_version": 1,
        })
        check("A writes its own event", status == 200 and body.get("ok"), f"HTTP {status} {body}")
        status, pushed = call(PORTS["A"], "/api/mesh/push", {"peer": "B"})
        check("A delivers to B", status == 200 and pushed.get("acked") == 1, f"HTTP {status} {pushed}")

        status, b_status = call(PORTS["B"], "/api/mesh/status")
        check("B committed the event from A",
              status == 200 and b_status["events"]["by_origin"].get("A") == 1,
              f"B events by origin: {b_status.get('events', {}).get('by_origin')}")

        # 2. Per-destination state.
        state = {(row["destination"], row["state"]): row["n"] for row in b_status["outbox"]}
        status, a_status = call(PORTS["A"], "/api/mesh/status")
        pending = {row["destination"]: row["n"] for row in a_status["outbox"] if row["state"] == "pending"}
        check("per-destination status is kept",
              pending.get("R") == 1 and pending.get("B", 0) == 0,
              f"pending on A: {pending} (B acked, R still pending)")

        # 3. Relay forwards the same envelope.
        call(PORTS["A"], "/api/mesh/append", {
            "entity": "stock", "entity_id": "IT-002", "event_type": "SALES",
            "payload": {"qty": 1}, "document_id": "INV-2", "document_version": 1,
        })
        status, relayed = call(PORTS["A"], "/api/mesh/push", {"peer": "B", "relay": "R"})
        _, b_after = call(PORTS["B"], "/api/mesh/status")
        check("the relay forwards without writing a new event",
              status == 200 and relayed.get("acked") == 1
              and b_after["events"]["by_origin"].get("A") == 2
              and "R" not in b_after["events"]["by_origin"],
              f"push {relayed}, B by origin {b_after['events']['by_origin']}")

        # 4. No signature.
        status, body = call(PORTS["B"], "/api/mesh/inbound",
                            {"envelopes": [], "destination": "B"})
        check("an unsigned request is refused", status == 401, f"HTTP {status} {body}")

        # 5. Signed, but not a listed peer.
        payload = json.dumps({"envelopes": [{"event_id": "X:1"}], "destination": "B"}).encode("utf-8")
        status, body = call(PORTS["B"], "/api/mesh/inbound",
                            json.loads(payload), headers=sign("INTRUDER", KEY, "/api/mesh/inbound", payload))
        check("a node outside the peer list is refused", status == 403, f"HTTP {status} {body}")

        # 6. Catch-up: both events are already on B.
        status, caught = call(PORTS["B"], "/api/mesh/catch-up", {"peer": "A"})
        check("catch-up accepts nothing twice",
              status == 200 and caught.get("accepted") == 0 and caught.get("duplicate") == 2,
              f"HTTP {status} {caught}")

        # 7. Same document id and version, different payload, two origins.
        call(PORTS["A"], "/api/mesh/append", {
            "entity": "stock", "entity_id": "IT-003", "event_type": "ADJUSTMENT_POS",
            "payload": {"qty": 5}, "document_id": "ADJ-9", "document_version": 1,
        })
        call(PORTS["R"], "/api/mesh/append", {
            "entity": "stock", "entity_id": "IT-003", "event_type": "ADJUSTMENT_POS",
            "payload": {"qty": 3}, "document_id": "ADJ-9", "document_version": 1,
        })
        call(PORTS["A"], "/api/mesh/push", {"peer": "B"})
        call(PORTS["R"], "/api/mesh/push", {"peer": "B"})
        _, conflicts = call(PORTS["B"], "/api/mesh/status")
        rows = conflicts.get("conflicts") or []
        check("two versions of one document are reported, not merged",
              len(rows) == 1 and set(rows[0]["origins"]) == {"A", "R"},
              f"conflicts: {rows}")

        failed = [name for name, ok, _ in checks if not ok]
        print(f"\nRESULT {len(checks) - len(failed)}/{len(checks)} checks pass")
        return 1 if failed else 0
    except Exception as exc:  # noqa: BLE001
        print(f"RUN FAILED: {type(exc).__name__}: {exc}")
        return 2
    finally:
        for process in processes:
            process.terminate()
        for process in processes:
            try:
                output, _ = process.communicate(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                output, _ = process.communicate()
            if output:
                text = output.decode("utf-8", "replace").strip()
                if text:
                    print(f"--- server log ---\n{text[-1500:]}")
        for path in folder.glob("*"):
            path.unlink(missing_ok=True)
        folder.rmdir()


if __name__ == "__main__":
    raise SystemExit(main())
