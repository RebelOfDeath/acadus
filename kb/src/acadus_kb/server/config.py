"""`server.toml`: where the server keeps its data, how people sign in, and
who may.

Secrets never live in this file. Each one is named by an `*_env` key and
read from that environment variable at startup, so the file can be
committed or mounted from a ConfigMap. A mode that needs a secret refuses to
start without it (fail closed)."""
from __future__ import annotations

import os
import tomllib
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

from ..kb import KBError

AUTH_MODES = ("oidc", "header", "token")
LOOPBACK_HOSTS = ("127.0.0.1", "localhost", "::1")

TEMPLATE = """\
# acadus-kb org server. Secrets come from the environment variables named
# by the *_env keys; never write a secret into this file.

[server]
data_dir = "{data_dir}"                # hosted KB folders, job logs, the SQLite database
database_url = ""                      # empty: SQLite at <data_dir>/control.sqlite
database_url_env = ""                  # or read the URL (postgresql+psycopg://...) from this variable
public_base_url = "http://127.0.0.1:8480"   # the URL people open; OIDC redirects are built from it
admins = []                            # emails with every right on every KB
allowed_domains = []                   # email domains that may sign in; ["*"] allows any
session_secret_env = "ACADUS_SESSION_SECRET"
session_hours = 168
import_dirs = []                       # folders the HTTP API may import KBs from (the CLI may import any)

[auth]
mode = "{mode}"                        # oidc | header | token
identity_header = "X-Auth-Request-Email"     # header mode
proxy_secret_header = "X-Acadus-Proxy-Secret"
proxy_secret_env = "ACADUS_PROXY_SECRET"
token_env = "ACADUS_SERVER_TOKEN"      # token mode: the bootstrap admin token
token_user = "admin@localhost"
pat_default_days = 90
pat_max_days = 365

[auth.oidc]
issuer = ""                            # https://accounts.google.com
client_id = ""
client_secret_env = "ACADUS_OIDC_CLIENT_SECRET"
scopes = "openid email profile"
redirect_path = "/auth/callback"
domain_claim = ""                      # "hd" for Google Workspace

[jobs]
max_concurrent = 2
model_key_env = "ACADUS_MODEL_KEY"     # passed to job subprocesses under the name the KB's provider reads

[export]
branch = "main"
token_env = "ACADUS_EXPORT_TOKEN"      # HTTPS remotes: a token sent as basic auth
token_user = "x-access-token"
ssh_key_file = ""                      # SSH remotes: a deploy key file (a mounted secret)
known_hosts_file = ""
allow_local = false                    # allow file:// remotes (tests and single-machine setups)
"""


@dataclass
class OIDCConfig:
    issuer: str = ""
    client_id: str = ""
    client_secret_env: str = "ACADUS_OIDC_CLIENT_SECRET"
    scopes: str = "openid email profile"
    redirect_path: str = "/auth/callback"
    domain_claim: str = ""


@dataclass
class ServerConfig:
    path: Path | None = None
    data_dir: Path = Path("data")
    database_url: str = ""
    database_url_env: str = ""
    public_base_url: str = "http://127.0.0.1:8480"
    admins: list[str] = field(default_factory=list)
    allowed_domains: list[str] = field(default_factory=list)
    session_secret_env: str = "ACADUS_SESSION_SECRET"
    session_hours: float = 168
    import_dirs: list[Path] = field(default_factory=list)
    mode: str = "token"
    identity_header: str = "X-Auth-Request-Email"
    proxy_secret_header: str = "X-Acadus-Proxy-Secret"
    proxy_secret_env: str = "ACADUS_PROXY_SECRET"
    token_env: str = "ACADUS_SERVER_TOKEN"
    token_user: str = "admin@localhost"
    pat_default_days: int = 90
    pat_max_days: int = 365
    oidc: OIDCConfig = field(default_factory=OIDCConfig)
    max_concurrent: int = 2
    model_key_env: str = "ACADUS_MODEL_KEY"
    export_branch: str = "main"
    export_token_env: str = "ACADUS_EXPORT_TOKEN"
    export_token_user: str = "x-access-token"
    export_ssh_key_file: str = ""
    export_known_hosts_file: str = ""
    export_allow_local: bool = False

    # Derived ---------------------------------------------------------------------------
    @property
    def kbs_dir(self) -> Path:
        return self.data_dir / "kbs"

    @property
    def jobs_dir(self) -> Path:
        return self.data_dir / "jobs"

    @property
    def secure_cookies(self) -> bool:
        return self.public_base_url.startswith("https://")

    def db_url(self) -> str:
        if self.database_url_env:
            url = os.environ.get(self.database_url_env) or ""
            if not url:
                raise KBError(f"server.database_url_env names {self.database_url_env}, which is not set")
            return url
        return self.database_url or f"sqlite:///{(self.data_dir / 'control.sqlite').as_posix()}"

    def secret(self, env: str) -> str | None:
        return os.environ.get(env) or None if env else None

    def secret_env_names(self) -> list[str]:
        """Every variable that holds a server secret; job subprocesses never see them."""
        names = [self.session_secret_env, self.proxy_secret_env, self.token_env, self.oidc.client_secret_env,
                 self.database_url_env, self.export_token_env, self.model_key_env]
        return [n for n in names if n]

    def is_admin_email(self, email: str) -> bool:
        return email.lower() in {a.lower() for a in self.admins}

    def domain_allowed(self, email: str) -> bool:
        if "*" in self.allowed_domains:
            return True
        domain = email.rsplit("@", 1)[-1].lower()
        return domain in {d.lower().lstrip("@") for d in self.allowed_domains}


def _str_list(value, key: str) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
        raise KBError(f"{key} must be a list of strings")
    return [v.strip() for v in value if v.strip()]


def check_endpoint_url(url: str, what: str) -> None:
    """HTTPS, or plain HTTP to a loopback address (a local issuer in tests or
    on one machine, where no network carries the traffic)."""
    parts = urlsplit(url)
    if parts.scheme == "https" and parts.hostname:
        return
    if parts.scheme == "http" and parts.hostname in LOOPBACK_HOSTS:
        return
    raise KBError(f"{what} must be an https:// URL (or http:// on a loopback address), not {url!r}")


def load(path: Path | str) -> ServerConfig:
    path = Path(path).expanduser().resolve()
    if not path.exists():
        raise KBError(f"no server config at {path}; `acadus-kb server init --config {path}` writes one")
    try:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
    except tomllib.TOMLDecodeError as e:
        raise KBError(f"{path}: {e}")
    return from_dict(data, base=path.parent, path=path)


def from_dict(data: dict, base: Path | None = None, path: Path | None = None) -> ServerConfig:
    base = base or Path.cwd()
    srv, auth, jobs, export = (data.get(k) or {} for k in ("server", "auth", "jobs", "export"))
    oidc = auth.get("oidc") or {}
    data_dir = Path(srv.get("data_dir") or "data").expanduser()
    cfg = ServerConfig(
        path=path,
        data_dir=(data_dir if data_dir.is_absolute() else base / data_dir).resolve(),
        database_url=str(srv.get("database_url") or ""),
        database_url_env=str(srv.get("database_url_env") or ""),
        public_base_url=str(srv.get("public_base_url") or "http://127.0.0.1:8480").rstrip("/"),
        admins=[a.lower() for a in _str_list(srv.get("admins"), "server.admins")],
        allowed_domains=_str_list(srv.get("allowed_domains"), "server.allowed_domains"),
        session_secret_env=str(srv.get("session_secret_env", "ACADUS_SESSION_SECRET")),
        session_hours=float(srv.get("session_hours", 168)),
        import_dirs=[(Path(p).expanduser() if Path(p).expanduser().is_absolute() else base / p).resolve()
                     for p in _str_list(srv.get("import_dirs"), "server.import_dirs")],
        mode=str(auth.get("mode") or "token"),
        identity_header=str(auth.get("identity_header") or "X-Auth-Request-Email"),
        proxy_secret_header=str(auth.get("proxy_secret_header") or "X-Acadus-Proxy-Secret"),
        proxy_secret_env=str(auth.get("proxy_secret_env", "ACADUS_PROXY_SECRET")),
        token_env=str(auth.get("token_env", "ACADUS_SERVER_TOKEN")),
        token_user=str(auth.get("token_user") or "admin@localhost").lower(),
        pat_default_days=int(auth.get("pat_default_days", 90)),
        pat_max_days=int(auth.get("pat_max_days", 365)),
        oidc=OIDCConfig(
            issuer=str(oidc.get("issuer") or "").rstrip("/"),
            client_id=str(oidc.get("client_id") or ""),
            client_secret_env=str(oidc.get("client_secret_env", "ACADUS_OIDC_CLIENT_SECRET")),
            scopes=str(oidc.get("scopes") or "openid email profile"),
            redirect_path=str(oidc.get("redirect_path") or "/auth/callback"),
            domain_claim=str(oidc.get("domain_claim") or ""),
        ),
        max_concurrent=max(1, int(jobs.get("max_concurrent", 2))),
        model_key_env=str(jobs.get("model_key_env", "ACADUS_MODEL_KEY")),
        export_branch=str(export.get("branch") or "main"),
        export_token_env=str(export.get("token_env", "ACADUS_EXPORT_TOKEN")),
        export_token_user=str(export.get("token_user") or "x-access-token"),
        export_ssh_key_file=str(export.get("ssh_key_file") or ""),
        export_known_hosts_file=str(export.get("known_hosts_file") or ""),
        export_allow_local=bool(export.get("allow_local", False)),
    )
    validate(cfg)
    return cfg


def validate(cfg: ServerConfig) -> None:
    """Static checks that need no secret. `check_secrets` runs at startup."""
    if cfg.mode not in AUTH_MODES:
        raise KBError(f"auth.mode must be one of {', '.join(AUTH_MODES)}, not {cfg.mode!r}")
    parts = urlsplit(cfg.public_base_url)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.path not in ("", "/"):
        raise KBError(f"server.public_base_url must be a scheme and host such as https://kb.example.org, not {cfg.public_base_url!r}")
    if cfg.mode in ("oidc", "header") and not cfg.allowed_domains:
        raise KBError(f"auth.mode = {cfg.mode!r} needs server.allowed_domains (a list of email domains, or [\"*\"] for any)")
    if cfg.mode == "oidc":
        if not cfg.oidc.issuer or not cfg.oidc.client_id:
            raise KBError("auth.mode = \"oidc\" needs auth.oidc.issuer and auth.oidc.client_id")
        check_endpoint_url(cfg.oidc.issuer, "auth.oidc.issuer")
        if not cfg.oidc.redirect_path.startswith("/") or cfg.oidc.redirect_path.startswith("//"):
            raise KBError("auth.oidc.redirect_path must be a path such as /auth/callback")
        if "openid" not in cfg.oidc.scopes.split():
            raise KBError("auth.oidc.scopes must include openid")
    if cfg.mode == "header" and not cfg.proxy_secret_env:
        raise KBError("auth.mode = \"header\" needs auth.proxy_secret_env")
    if cfg.pat_default_days < 1 or cfg.pat_max_days < cfg.pat_default_days:
        raise KBError("auth.pat_default_days must be at least 1 and at most auth.pat_max_days")
    if cfg.session_hours <= 0:
        raise KBError("server.session_hours must be positive")


def check_secrets(cfg: ServerConfig) -> list[str]:
    """Refuses to start a mode whose secret is missing. Returns warnings."""
    warnings = []
    if cfg.mode == "oidc":
        if not cfg.secret(cfg.oidc.client_secret_env):
            raise KBError(f"auth.mode = \"oidc\" needs the client secret in ${cfg.oidc.client_secret_env}")
        if not cfg.secret(cfg.session_secret_env):
            raise KBError(f"auth.mode = \"oidc\" needs a session signing key in ${cfg.session_secret_env} "
                          "(for example `python -c 'import secrets; print(secrets.token_urlsafe(32))'`)")
    if cfg.mode == "header" and not cfg.secret(cfg.proxy_secret_env):
        raise KBError(f"auth.mode = \"header\" needs the proxy secret in ${cfg.proxy_secret_env}")
    if cfg.mode == "token" and not cfg.secret(cfg.token_env):
        raise KBError(f"auth.mode = \"token\" needs the bootstrap token in ${cfg.token_env}")
    secret = cfg.secret(cfg.session_secret_env)
    if secret is None:
        warnings.append(f"${cfg.session_secret_env} is not set: browser sessions are signed with a random key "
                        "and end when the server restarts")
    elif len(secret) < 16:
        raise KBError(f"${cfg.session_secret_env} is too short; use at least 16 characters")
    return warnings


def write_template(path: Path, data_dir: str = "data", mode: str = "token") -> bool:
    if path.exists():
        return False
    if mode not in AUTH_MODES:
        raise KBError(f"--auth must be one of {', '.join(AUTH_MODES)}")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(TEMPLATE.format(data_dir=data_dir.replace("\\", "/"), mode=mode), encoding="utf-8")
    return True
