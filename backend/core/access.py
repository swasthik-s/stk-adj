"""
access.py — the module catalog and the role-based access rules.

Every screen in the app is a module. A user sees a module when two things are
true:
  1. the company enabled the module in the first-run setup (features), and
  2. the user's role or the per-user module list allows it.

Admins can give one user a custom module list. When no custom list is set, the
role default applies. The backend checks the role on every protected write.
"""

from __future__ import annotations

import json
from typing import Any

ROLES = ("admin", "manager", "cashier", "viewer")

# (id, label, group). The ids match ModuleId in lib/app-modules.ts.
MODULE_CATALOG: tuple[tuple[str, str, str], ...] = (
    ("overview", "Overview", "Workspace"),
    ("catalogue", "Item master", "Workspace"),
    ("pdf", "PDF tools", "Workspace"),
    ("image", "Image tools", "Workspace"),
    ("negative", "Negative stock", "Inventory"),
    ("audit", "Master audit", "Inventory"),
    ("fixer", "Item fixer", "Inventory"),
    ("images", "Image fixer", "Inventory"),
    ("templates", "Item templates", "Inventory"),
    ("layouts", "Custom layouts", "Inventory"),
    ("assistant", "AI assistant", "Intelligence"),
    ("repricer", "Repricer", "Intelligence"),
    ("risk", "Risk analyser", "Intelligence"),
    ("orders", "Order creator", "Intelligence"),
    ("promotions", "Promotions", "Intelligence"),
    ("reports", "Reports", "Intelligence"),
    ("item-intel", "Item intelligence", "Stock"),
    ("movements", "Stock movements", "Stock"),
    ("reconciliation", "Reconciliation", "Stock"),
    ("exceptions", "Exceptions", "Stock"),
    ("quality", "Data quality", "Stock"),
    ("intel-reports", "Intelligence reports", "Stock"),
    ("health", "System health", "Stock"),
    ("procurement", "Procurement", "Operations"),
    ("warehouse", "Warehouse", "Operations"),
    ("finance", "Finance", "Operations"),
    ("accounting", "Accounting", "Operations"),
    ("production", "Production", "Operations"),
    ("assets", "Assets", "Operations"),
    ("people", "People", "Operations"),
    ("crm", "Customers", "Operations"),
    ("head-office", "Head office", "Operations"),
    ("users", "Users & access", "Operations"),
    ("labels", "Label designer", "Printing"),
    ("batch", "Batch print", "Printing"),
    ("sheet", "A4 label sheet", "Printing"),
    ("approvals", "Approvals", "System"),
    ("governance", "Governance", "System"),
    ("archive", "Archive", "System"),
    ("database", "Database", "System"),
    ("network", "Network", "System"),
    ("settings", "Settings", "System"),
)

ALL_MODULES: tuple[str, ...] = tuple(item[0] for item in MODULE_CATALOG)

ROLE_DEFAULTS: dict[str, tuple[str, ...]] = {
    "admin": ALL_MODULES,
    "manager": tuple(m for m in ALL_MODULES if m not in ("users", "database")),
    "cashier": (
        "overview", "catalogue", "labels", "batch", "sheet", "orders", "promotions",
        "procurement", "crm", "people", "exceptions", "reports",
    ),
    "viewer": (
        "overview", "catalogue", "reports", "intel-reports", "item-intel", "movements",
        "quality", "exceptions", "procurement", "warehouse", "finance", "accounting",
        "people", "assets", "crm", "head-office", "labels", "batch", "sheet", "archive",
        "approvals", "governance", "network", "health",
    ),
}

# What each role may change. Reads stay open to signed-in users.
#   admin  — system settings, database, users
#   manage — master data, configuration
#   write  — operational records (orders, receipts, invoices, payments)
ROLE_ACTIONS: dict[str, tuple[str, ...]] = {
    "admin": ("admin", "manage", "write"),
    "manager": ("manage", "write"),
    "cashier": ("write",),
    "viewer": (),
}

ROLE_LABELS: dict[str, str] = {
    "admin": "Administrator",
    "manager": "Manager",
    "cashier": "Cashier",
    "viewer": "Viewer",
}


def parse_modules(raw: Any) -> list[str] | None:
    """Read a stored or posted module list. None means "use the role default"."""
    if raw is None or raw == "":
        return None
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except Exception:
            return None
    if not isinstance(raw, (list, tuple)):
        return None
    picked = [str(item) for item in raw if str(item) in ALL_MODULES]
    return list(dict.fromkeys(picked))


def encode_modules(modules: list[str] | None) -> str | None:
    return None if modules is None else json.dumps(modules)


def modules_for(role: str, raw: Any = None) -> list[str]:
    """The modules a user may open: per-user list, else the role default."""
    custom = parse_modules(raw)
    if custom is not None:
        return custom
    return list(ROLE_DEFAULTS.get(role, ()))


def can_write(role: str, action: str) -> bool:
    """action: 'admin' (system), 'manage' (master data), 'write' (records)."""
    return action in ROLE_ACTIONS.get(role, ())


def catalog() -> list[dict[str, str]]:
    return [{"id": m, "label": label, "group": group} for m, label, group in MODULE_CATALOG]


def role_defaults() -> dict[str, list[str]]:
    return {role: list(modules) for role, modules in ROLE_DEFAULTS.items()}
