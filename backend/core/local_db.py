"""
local_db.py — the PostgreSQL server that runs on this PC.

The server binaries are portable: they sit in ~/.stk-adj/postgres and need no
installer and no administrator rights. The data folder is ~/.stk-adj/pgdata.
The server listens on 127.0.0.1 only, on port 5433 (STK_LOCAL_DB_PORT), with
trust login for the local user. It holds a full copy of the STOX tables.

    start()   start the server (initdb the first time) and make the database
    status()  installed / running / uri
    stop()    stop the server

Set STK_LOCAL_DB_DIR / STK_LOCAL_PGDATA / STK_LOCAL_DB_PORT / STK_LOCAL_DB_URI
to change the defaults.
"""

from __future__ import annotations

import os
import subprocess
import time
from pathlib import Path
from typing import Any

import psycopg

BASE = Path.home() / ".stk-adj"
BIN_DIR = Path(os.getenv("STK_LOCAL_DB_DIR") or (BASE / "postgres")) / "bin"
DATA_DIR = Path(os.getenv("STK_LOCAL_PGDATA") or (BASE / "pgdata"))
LOG_FILE = BASE / "local-postgres.log"
PORT = int(os.getenv("STK_LOCAL_DB_PORT") or 5433)
DATABASE = os.getenv("STK_LOCAL_DB_NAME") or "stkadj"
USER = "postgres"


def default_uri() -> str:
    return os.getenv("STK_LOCAL_DB_URI") or f"postgresql://{USER}@127.0.0.1:{PORT}/{DATABASE}"


def _admin_uri() -> str:
    return f"postgresql://{USER}@127.0.0.1:{PORT}/postgres"


def installed() -> bool:
    return (BIN_DIR / "pg_ctl.exe").is_file() or (BIN_DIR / "pg_ctl").is_file()


def _pg_ctl() -> str:
    return str(BIN_DIR / ("pg_ctl.exe" if os.name == "nt" else "pg_ctl"))


def _initdb() -> str:
    return str(BIN_DIR / ("initdb.exe" if os.name == "nt" else "initdb"))


def _env() -> dict[str, str]:
    env = dict(os.environ)
    env["PATH"] = str(BIN_DIR) + os.pathsep + env.get("PATH", "")
    return env


def _run(args: list[str], timeout: int = 60) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        args,
        capture_output=True,
        text=True,
        timeout=timeout,
        env=_env(),
        cwd=str(DATA_DIR.parent),
    )


def running() -> bool:
    if not installed() or not (DATA_DIR / "PG_VERSION").is_file():
        return False
    try:
        result = _run([_pg_ctl(), "status", "-D", str(DATA_DIR)], timeout=15)
    except Exception:
        return False
    return result.returncode == 0


def _init() -> tuple[bool, str]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    BASE.mkdir(parents=True, exist_ok=True)
    result = _run([
        _initdb(), "-D", str(DATA_DIR), "-U", USER,
        "--auth=trust", "-E", "UTF8", "--locale=C",
    ], timeout=120)
    if result.returncode != 0 and not (DATA_DIR / "PG_VERSION").is_file():
        return False, (result.stderr or result.stdout or "initdb failed").strip()[:400]
    conf = DATA_DIR / "postgresql.conf"
    with conf.open("a", encoding="utf-8") as handle:
        handle.write(
            "\n# STK-ADJ local settings\n"
            f"port = {PORT}\n"
            "listen_addresses = '127.0.0.1'\n"
            "max_connections = 60\n"
            "shared_buffers = 128MB\n"
            "logging_collector = off\n"
        )
    return True, "Local database folder created."


def _ensure_database() -> tuple[bool, str]:
    try:
        with psycopg.connect(_admin_uri(), connect_timeout=5, autocommit=True) as conn:
            exists = conn.execute(
                "select 1 from pg_database where datname = %s", (DATABASE,)
            ).fetchone()
            if not exists:
                conn.execute(f'create database "{DATABASE}"')
        return True, ""
    except Exception as exc:
        return False, f"{type(exc).__name__}: {exc}"


def start() -> tuple[bool, str]:
    """Start local PostgreSQL if it is installed. Safe to call many times."""
    if not installed():
        return False, (
            "Local PostgreSQL is not set up. The server folder "
            f"{BIN_DIR.parent} is missing."
        )
    if not (DATA_DIR / "PG_VERSION").is_file():
        ok, detail = _init()
        if not ok:
            return False, detail
    if not running():
        BASE.mkdir(parents=True, exist_ok=True)
        # The server process must not hold our output pipes, or this call would
        # wait for it forever. It writes to its own log file instead.
        flags = 0
        if os.name == "nt":
            flags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
        result = subprocess.run(
            [
                _pg_ctl(), "start", "-D", str(DATA_DIR), "-l", str(LOG_FILE),
                "-o", f"-p {PORT}", "-w", "-t", "40",
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=60,
            env=_env(),
            cwd=str(DATA_DIR.parent),
            creationflags=flags,
        )
        if result.returncode != 0:
            detail = ""
            try:
                detail = LOG_FILE.read_text("utf-8", errors="replace")[-400:]
            except Exception:
                pass
            return False, f"Local PostgreSQL did not start. {detail.strip()}"
    ok, detail = _ensure_database()
    if not ok:
        return False, detail
    return True, f"Local PostgreSQL is running on 127.0.0.1:{PORT}."


def stop() -> tuple[bool, str]:
    if not running():
        return True, "Local PostgreSQL is not running."
    result = _run([_pg_ctl(), "stop", "-D", str(DATA_DIR), "-m", "fast", "-w", "-t", "20"], timeout=40)
    if result.returncode != 0:
        return False, (result.stderr or result.stdout or "stop failed").strip()[:300]
    return True, "Local PostgreSQL stopped."


def status() -> dict[str, Any]:
    is_running = running()
    return {
        "installed": installed(),
        "running": is_running,
        "uri": default_uri() if is_running else "",
        "data_dir": str(DATA_DIR),
        "detail": (
            f"Local PostgreSQL is running on 127.0.0.1:{PORT}."
            if is_running
            else "Local PostgreSQL is not running."
            if installed()
            else "Local PostgreSQL is not set up on this PC."
        ),
    }


def wait_ready(seconds: float = 10.0) -> bool:
    deadline = time.time() + seconds
    while time.time() < deadline:
        try:
            with psycopg.connect(_admin_uri(), connect_timeout=2) as conn:
                conn.execute("select 1")
            return True
        except Exception:
            time.sleep(0.25)
    return False
