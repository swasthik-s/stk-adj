"""
mesh_acceptance.py — run the STOX distributed-network acceptance test.

Four outlet nodes and one head-office node, each with its own database, plus a
cloud relay. Every check in the specification is executed against the real
engine in backend/core/mesh.py and reported PASS or FAIL.

    .venv/Scripts/python.exe scripts/mesh_acceptance.py
    .venv/Scripts/python.exe scripts/mesh_acceptance.py --keep

Each node gets one database file under the system temp folder, or one
PostgreSQL database when --postgres-uri-template is given, for example:
    --postgres-uri-template "postgresql://postgres:pw@127.0.0.1:5432/stox_{node}"
The database must already exist; the script only creates tables.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.core.mesh import SCHEMA_VERSION, SOFTWARE, Mesh, MeshNetwork  # noqa: E402

NODES = {
    "A": ("outlet", "Outlet A"),
    "B": ("outlet", "Outlet B"),
    "C": ("outlet", "Outlet C"),
    "D": ("outlet", "Outlet D"),
    "HQ": ("head", "Head Office"),
}
RELAY = "CLOUD-RELAY"

results: list[tuple[int, str, bool, str]] = []


def check(num: int, name: str, ok: bool, evidence: str) -> None:
    results.append((num, name, bool(ok), evidence))


def stock_event(mesh: Mesh, doc: str, qty: int, item: str = "IT-001") -> dict:
    return mesh.append(
        "stock",
        item,
        "GRN",
        {"item_no": item, "qty": qty, "branch": mesh.node_id},
        document_id=doc,
        document_version=1,
    )


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--keep", action="store_true", help="keep the node databases")
    ap.add_argument("--postgres-uri-template", default=None)
    args = ap.parse_args()

    root = Path(tempfile.mkdtemp(prefix="stox-mesh-"))
    key = hashlib.sha256(b"stox-acceptance-cluster-key").hexdigest()
    net = MeshNetwork(key)
    nodes: dict[str, Mesh] = {}

    def target(node: str) -> str:
        if args.postgres_uri_template:
            return args.postgres_uri_template.format(node=node.lower())
        return str(root / f"{node.lower()}.db")

    try:
        for node_id, (kind, name) in NODES.items():
            nodes[node_id] = Mesh(node_id, kind, name, target(node_id), key)
            net.add(nodes[node_id])

        a, b, c, d, hq = (nodes[k] for k in ("A", "B", "C", "D", "HQ"))

        # Peer permissions: B accepts stock and sales from A only.
        a.add_peer("B", entities={"stock", "sales"})
        a.add_peer("C")
        a.add_peer("HQ", role="head")
        b.add_peer("A", entities={"stock", "sales"})
        b.add_peer("D")
        b.add_peer("HQ", role="head")
        c.add_peer("A")
        c.add_peer("HQ", role="head")
        d.add_peer("B")
        d.add_peer("HQ", role="head")
        for outlet in ("A", "B", "C", "D"):
            hq.add_peer(outlet)

        for pair in (("A", "B"), ("A", "C"), ("A", "D"), ("B", "C"), ("B", "D"), ("C", "D")):
            net.link(*pair)
        for outlet in ("A", "B", "C", "D"):
            net.link(outlet, "HQ")
            net.link(outlet, RELAY)

        # 1 — identical software on every node
        versions = {n: nodes[n].software for n in nodes}
        same = len({json.dumps(v, sort_keys=True) for v in versions.values()}) == 1
        check(
            1,
            "All five nodes run the same STOX software",
            same and SCHEMA_VERSION == "mesh-1",
            f"{SOFTWARE} / {SCHEMA_VERSION} on {len(versions)} nodes",
        )

        # 2 — A to B, direct
        e1 = stock_event(a, "GRN-A1", 10)
        r1 = a.push("B", net)
        check(
            2,
            "Outlet A sends transactions directly to Outlet B",
            b.event_count("A") == 1 and r1["acked"] == 1,
            f"A:1 accepted by B, ack received ({b.event_count('A')} event)",
        )

        # 3 — A to C, direct
        e2 = stock_event(a, "GRN-A2", 4)
        r2 = a.push("C", net)
        check(
            3,
            "Outlet A sends transactions directly to Outlet C",
            c.event_count("A") == 2 and r2["acked"] >= 1,
            f"C holds {c.event_count('A')} events from A",
        )

        # 4 — B and D exchange events
        stock_event(b, "GRN-B1", 7)
        b.push("D", net)
        stock_event(d, "GRN-D1", 3)
        d.push("B", net)
        both = b.event_count("D") == 1 and d.event_count("B") == 1
        check(4, "Outlet B exchanges events with Outlet D", both, "B and D each hold 1 event from the other")

        # 5 — every outlet to head office
        stock_event(c, "GRN-C1", 6)  # C's own local transaction
        for outlet in (a, b, c, d):
            outlet.push("HQ", net)
        hq_origins = hq.report()["by_origin"]
        check(
            5,
            "Every outlet synchronizes with head office",
            all(k in hq_origins for k in ("A", "B", "C", "D")),
            "HQ holds " + ", ".join(f"{k}:{v}" for k, v in sorted(hq_origins.items())),
        )

        # 6 — cloud relay as an alternative route
        net.cut("A", "B")
        stock_event(a, "GRN-A3", 5)
        direct = a.push("B", net)
        relayed = a.push("B", net, relay=RELAY)
        via_relay = b.event_count("A") >= 3 and relayed["acked"] >= 1
        check(
            6,
            "Cloud relay is available as an alternative route",
            direct["acked"] == 0 and via_relay,
            f"direct link down ({direct['detail']}); relay accepted {relayed['acked']} event(s)",
        )
        net.link("A", "B")

        # 7 — head office inspects every outlet
        views = {n: len(hq.branch_view(n)) for n in ("A", "B", "C", "D")}
        check(
            7,
            "Head office can inspect transactions from every outlet",
            all(v > 0 for v in views.values()),
            "branch view " + ", ".join(f"{k}:{v}" for k, v in views.items()),
        )

        # 8 — outlet works with no internet
        for peer in ("B", "C", "D", "HQ", RELAY):
            net.cut("A", peer)
        before = a.event_count("A")
        offline = stock_event(a, "GRN-A4", 9)
        local_ok = a.event_count("A") == before + 1
        check(
            8,
            "An outlet continues operating without internet",
            local_ok,
            f"event {offline['event_id']} written locally with all links down",
        )
        for peer in ("B", "C", "D", "HQ", RELAY):
            net.link("A", peer)

        # 9 — outlet works when head office is down
        net.cut("A", "HQ")
        b_before = b.event_count("A")
        a.push("B", net)
        check(
            9,
            "An outlet continues operating when head office is unavailable",
            b.event_count("A") > b_before,
            "A replicated to B with the HQ link down",
        )
        net.link("A", "HQ")

        # 10 — forward to a disconnected peer when it reconnects
        net.cut("A", "B")
        for i in range(3):
            stock_event(a, f"GRN-A5-{i}", i + 1)
        held = len(a.pending("B"))
        net.link("A", "B")
        forwarded = a.push("B", net)
        check(
            10,
            "Events are forwarded to disconnected peers when they reconnect",
            held >= 3 and forwarded["acked"] >= 3,
            f"{held} events held in the outbox, {forwarded['acked']} delivered on reconnect",
        )

        # 11 — duplicate delivery does not duplicate transactions
        env = a.envelope(e1["event_id"])
        before = b.event_count("A")
        first = b.receive(env, "A")
        second = b.receive(env, "A")
        check(
            11,
            "Duplicate delivery does not duplicate transactions",
            second["status"] == "duplicate" and b.event_count("A") == before,
            f"second delivery returned '{second['status']}', count stayed {before}",
        )

        # 12 — nothing is lost after a node restart
        net.cut("D", "HQ")
        stock_event(d, "GRN-D2", 11)
        stock_event(d, "GRN-D3", 12)
        pending_before = len(d.pending("HQ"))
        d.close()
        d = Mesh("D", "outlet", "Outlet D", target("D"), key)
        net.replace(d)
        net.link("D", "HQ")
        after_restart = d.push("HQ", net)
        check(
            12,
            "No event is lost after a node restart",
            pending_before >= 2 and after_restart["acked"] >= 2 and hq.event_count("D") >= 3,
            f"{pending_before} pending events survived the restart, {after_restart['acked']} delivered",
        )

        # 13 — permission restrictions apply to peer replication
        stock_event(a, "GRN-A6", 2)
        finance = a.append("finance", "INV-1", "INVOICE_POST", {"amount": 500})
        a.push("B", net)
        rejected = b.db.row("select reason from mesh_rejects where event_id = ?", (finance["event_id"],))
        outsider = Mesh("Z", "outlet", "Unlisted Outlet", str(root / "z.db"), key)
        outsider_event = stock_event(outsider, "GRN-Z1", 1)
        unknown = b.receive(outsider_event, "Z")
        outsider.close()
        check(
            13,
            "Permission restrictions apply to direct peer replication",
            bool(rejected) and rejected["reason"] == "not_authorized" and unknown["status"] == "not_authorized",
            f"B refused A's 'finance' event ({rejected['reason'] if rejected else 'no record'}); "
            f"unlisted node Z refused ({unknown['status']})",
        )

        # 14 — consolidated report reconciles with the source outlets
        for mesh in (a, b, c, d):
            mesh.push_all(net)
        hq_origins = hq.report()["by_origin"]
        local = {m.node_id: m.event_count(m.node_id) for m in (a, b, c, d)}
        diff = {n: (local[n], hq_origins.get(n, 0)) for n in local if local[n] != hq_origins.get(n, 0)}
        check(
            14,
            "Consolidated reports reconcile with source outlet transactions",
            not diff,
            "HQ totals identical to each outlet's own log: "
            + ", ".join(f"{n}:{local[n]}" for n in sorted(local))
            if not diff
            else f"mismatch {diff}",
        )

        print()
        print(f"STOX MESH ACCEPTANCE  —  {SOFTWARE} / {SCHEMA_VERSION}")
        print(f"databases: {root if not args.postgres_uri_template else args.postgres_uri_template}")
        print()
        print(f"{'#':>2}  {'RESULT':<6}  CHECK")
        print("-" * 100)
        for num, name, ok, evidence in results:
            print(f"{num:>2}  {'PASS' if ok else 'FAIL':<6}  {name}")
            print(f"          {evidence}")
        passed = sum(1 for *_, ok, _ in results if ok)
        print("-" * 100)
        print(f"RESULT  {passed}/{len(results)} checks pass")
        print()

        journal = root / "acceptance.json"
        journal.write_text(json.dumps([{"check": n, "name": s, "pass": ok, "evidence": e}
                                      for n, s, ok, e in results], indent=2), encoding="utf-8")
        return 0 if passed == len(results) else 1
    finally:
        for mesh in list(net.nodes.values()):
            try:
                mesh.close()
            except Exception:
                pass
        if not args.keep:
            shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
