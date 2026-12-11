"""
make_node_identity.py — create the cluster CA and per-node certificates.

    .venv/Scripts/python.exe scripts/make_node_identity.py ca
    .venv/Scripts/python.exe scripts/make_node_identity.py node OUT-001
    .venv/Scripts/python.exe scripts/make_node_identity.py list
    .venv/Scripts/python.exe scripts/make_node_identity.py revoke <fingerprint> [reason]

The files go to STOX_KEYS, default `~/.stk-adj/keys`. Copy `ca.pem` and every
`nodes/<node>.pem` to each node before a node leaves a trusted LAN. A private
key never leaves its own machine.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.core import node_identity  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="STOX cluster certificates")
    parser.add_argument("action", choices=("ca", "node", "list", "revoke"))
    parser.add_argument("value", nargs="?", default="")
    parser.add_argument("reason", nargs="?", default="")
    arguments = parser.parse_args()
    folder = node_identity.keys_folder()

    try:
        if arguments.action == "ca":
            result = node_identity.create_ca(folder)
        elif arguments.action == "node":
            if not arguments.value:
                print("Say which node, for example: node OUT-001")
                return 2
            result = node_identity.issue_node(folder, arguments.value)
        elif arguments.action == "revoke":
            result = node_identity.revoke(folder, arguments.value, arguments.reason)
        else:
            result = node_identity.identity_status(
                folder, None
            )
    except node_identity.IdentityError as exc:
        print(f"Refused: {exc}")
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
