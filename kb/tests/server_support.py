"""Fixtures for the org server tests. Every server test runs twice: on a
SQLite file and on Postgres (`ACADUS_TEST_PG_URL`, skipped when unset). Each
Postgres run gets its own schema, created and dropped around the test, so
runs never see each other's rows."""
from __future__ import annotations

import os
import secrets
import subprocess
from contextlib import contextmanager
from pathlib import Path

import pytest

sa = pytest.importorskip("sqlalchemy")
pytest.importorskip("psycopg")

from starlette.testclient import TestClient  # noqa: E402

from acadus_kb.server import config as C  # noqa: E402
from acadus_kb.server.admin import Admin  # noqa: E402
from acadus_kb.server.app import build_app  # noqa: E402
from acadus_kb.server.db import DB  # noqa: E402

PG_URL = os.environ.get("ACADUS_TEST_PG_URL")
TOKEN = "bootstrap-token-for-tests-0123456789"
SESSION_SECRET = "session-secret-for-tests-0123456789"
PROXY_SECRET = "proxy-secret-for-tests-0123456789"
ADMIN = "root@example.org"
DB_PARAMS = ["sqlite", "postgres"]


def _pg(url: str) -> str:
    return "postgresql+psycopg://" + url.split("://", 1)[1] if url.startswith("postgresql://") else url


@contextmanager
def temp_db_url(kind: str, tmp_path: Path):
    """A database URL for one test: a SQLite file in tmp_path, or a fresh
    Postgres schema that is dropped afterwards."""
    if kind == "sqlite":
        yield f"sqlite:///{(tmp_path / 'control.sqlite').as_posix()}"
        return
    if not PG_URL:
        pytest.skip("ACADUS_TEST_PG_URL is not set")
    schema = "t_" + secrets.token_hex(6)
    eng = sa.create_engine(_pg(PG_URL))
    with eng.begin() as con:
        con.exec_driver_sql(f"CREATE SCHEMA {schema}")
    sep = "&" if "?" in PG_URL else "?"
    try:
        yield f"{_pg(PG_URL)}{sep}options=-csearch_path%3D{schema}"
    finally:
        with eng.begin() as con:
            con.exec_driver_sql(f"DROP SCHEMA {schema} CASCADE")
        eng.dispose()


@pytest.fixture(params=DB_PARAMS)
def db_url(request, tmp_path):
    with temp_db_url(request.param, tmp_path) as url:
        yield url


@pytest.fixture
def server_env(monkeypatch):
    monkeypatch.setenv("ACADUS_SESSION_SECRET", SESSION_SECRET)
    monkeypatch.setenv("ACADUS_SERVER_TOKEN", TOKEN)
    monkeypatch.setenv("ACADUS_PROXY_SECRET", PROXY_SECRET)
    for k in ("ACADUS_USER", "ACADUS_KB_ROOT", "ACADUS_MODEL_KEY", "ACADUS_EXPORT_TOKEN"):
        monkeypatch.delenv(k, raising=False)


def make_cfg(tmp_path: Path, db_url: str, mode: str = "token", **sections) -> C.ServerConfig:
    data = {"server": {"data_dir": str(tmp_path / "data"), "database_url": db_url, "admins": [ADMIN],
                       "allowed_domains": ["example.org"], "public_base_url": "http://testserver"},
            "auth": {"mode": mode},
            "export": {"allow_local": True, "allowed_remote_prefixes": ["https://github.com/org/", "file:///"]}}
    for name, values in sections.items():
        target = data.setdefault(name, {})
        for k, v in values.items():
            if isinstance(v, dict):
                target.setdefault(k, {}).update(v)
            else:
                target[k] = v
    return C.from_dict(data, base=tmp_path)


class Org:
    """A running app plus shortcuts: `client()` for anonymous requests,
    `as_user(email)` for a client holding that person's PAT, and `admin`
    for direct operations."""

    def __init__(self, cfg, app):
        self.cfg = cfg
        self.app = app
        self.srv = app.state.server
        self.db = self.srv.db
        self.admin: Admin = self.srv.admin
        self.worker = self.srv.worker
        self._tokens: dict[tuple, str] = {}

    def client(self, **kw) -> TestClient:
        return TestClient(self.app, base_url="http://testserver", follow_redirects=False, **kw)

    def root(self) -> TestClient:
        return self.client(headers={"Authorization": f"Bearer {TOKEN}"})

    def pat(self, email: str, kb: str | None = None, read_only: bool = False) -> str:
        key = (email, kb, read_only)
        if key not in self._tokens:
            with self.db.read() as con:
                from acadus_kb.server.auth import find_user
                known = find_user(con, email)
            if known is None:
                self.admin.add_user("test", email)
            self._tokens[key] = self.admin.create_token("test", email, "test", kb, read_only)["token"]
        return self._tokens[key]

    def as_user(self, email: str, kb: str | None = None, read_only: bool = False) -> TestClient:
        return self.client(headers={"Authorization": f"Bearer {self.pat(email, kb, read_only)}"})

    def kb(self, slug: str, owner: str | None = None, kind: str = "shared", **kw) -> dict:
        return self.admin.create_kb("test", None, slug, slug.title(), kind, owner, **kw)

    def folder(self, slug: str) -> Path:
        return self.cfg.kbs_dir / slug


def build_org(cfg, worker_command=None) -> Org:
    return Org(cfg, build_app(cfg, worker_command=worker_command))


@pytest.fixture
def org(tmp_path, db_url, server_env):
    o = build_org(make_cfg(tmp_path, db_url))
    yield o
    o.worker.shutdown(timeout=5)
    o.db.dispose()


def git(root, *args) -> str:
    return subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, check=True).stdout


def open_db(url: str) -> DB:
    db = DB(url)
    db.migrate()
    return db
