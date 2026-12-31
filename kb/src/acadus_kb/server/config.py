"""`server.toml`: where the server keeps its data, how people sign in, and
who may.

Secrets never live in this file. Each one is named by an `*_env` key and
read from that environment variable at startup, so the file can be
committed or mounted from a ConfigMap. A mode that needs a secret refuses to
start without it (fail closed)."""
from __future__ import annotations

import ipaddress
import os
import re
import shutil
import tomllib
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

from ..kb import KBError
from ..util import parse_budget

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
trusted_proxies = []                   # CIDRs of reverse proxies whose X-Forwarded-For is believed (rate limits key on the client address)
mcp_cache_size = 64                    # built MCP servers kept in memory, one per KB, role, user, and token scope
job_database_url = ""                  # optional: a database role for job processes limited to the overlay tables
job_database_url_env = ""              # or read that URL from this variable

[auth]
mode = "{mode}"                        # oidc | header | token
identity_header = "X-Auth-Request-Email"     # header mode
proxy_secret_header = "X-Acadus-Proxy-Secret"
proxy_secret_env = "ACADUS_PROXY_SECRET"
token_env = "ACADUS_SERVER_TOKEN"      # token mode: the bootstrap admin token
token_user = "admin@localhost"
pat_default_days = 90
pat_max_days = 365
pat_max_per_user = 50                  # live tokens one person may hold
login_rate_per_minute = 30             # sign-in requests per client address per minute

[auth.oidc]
issuer = ""                            # https://accounts.google.com
client_id = ""
client_secret_env = "ACADUS_OIDC_CLIENT_SECRET"
scopes = "openid email profile"
redirect_path = "/auth/callback"
domain_claim = ""                      # "hd" for Google Workspace

[jobs]
max_concurrent = 2
model_key_env = "ACADUS_MODEL_KEY"     # the server's model key; jobs get it under provider.api_key_env
timeout_s = 21600                      # a job running longer is stopped and marked timed-out
pass_env = []                          # extra variables jobs may see, for example ["HTTPS_PROXY", "SSL_CERT_FILE"]
max_concurrent_asks = 4                # Ask questions answered at once across the server

[cache]                                # the paper cache every signed-in person may read and publish to
max_record_kb = 256                    # a published record larger than this is refused with a 400
retention_days = 0                     # `acadus-kb server cache prune` removes records older than this; 0 keeps all

# Every server-run job and every Ask uses these, whatever a KB's own acadus-kb.toml says.
[provider]
kind = "anthropic-sdk"                 # anthropic-sdk | openai-compatible | claude-cli
base_url = ""
base_url_env = ""                      # a variable holding the URL, when the URL carries a secret
api_key_env = "ANTHROPIC_API_KEY"      # the name jobs read the key under. With claude-cli, "CLAUDE_CODE_OAUTH_TOKEN"
#                                        # uses a Claude subscription (from `claude setup-token`), in auth.mode = "token"
#                                        # and for auth.token_user only
claude_bin = "claude"                  # claude-cli: the Claude Code binary on this server
model_card = "claude-sonnet-5-5"
model_light = "claude-sonnet-5-5"
model_synth = "claude-sonnet-5-5"
model_ask = "claude-opus-5-5"
# extra_headers = {{ "x-team" = "research" }}   # sent with every model request; a KB cannot add headers of its own.
#                                             # The values sit in this file, so keep secrets in base_url_env.

# Ceilings for Ask on hosted KBs: a KB's own web.ask_* value counts only up to these.
# Leave a key out for no ceiling.
[limits]
# ask_max_turns = 16
# ask_budget_usd = 1.0
# ask_timeout_s = 600

[export]
branch = "main"
debounce_s = 60                        # commits made in the server (decisions, notes) push at most once per KB per this many seconds
token_env = "ACADUS_EXPORT_TOKEN"      # HTTPS remotes: a token sent as basic auth
token_user = "x-access-token"
ssh_key_file = ""                      # SSH remotes: a deploy key file (a mounted secret)
known_hosts_file = ""                  # SSH remotes: pinned host keys (needed unless ssh_accept_new = true)
ssh_accept_new = false                 # SSH remotes without known_hosts_file: accept a host key on first use
allow_local = false                    # allow file:// remotes (tests and single-machine setups)
allowed_remote_prefixes = []           # export remotes must start with one of these, e.g. ["https://github.com/example-org/"]
"""


@dataclass
class OIDCConfig:
    issuer: str = ""
    client_id: str = ""
    client_secret_env: str = "ACADUS_OIDC_CLIENT_SECRET"
    scopes: str = "openid email profile"
    redirect_path: str = "/auth/callback"
    domain_claim: str = ""


PROVIDER_KINDS = ("anthropic-sdk", "openai-compatible", "claude-cli")
SUBSCRIPTION_ENV = "CLAUDE_CODE_OAUTH_TOKEN"      # where Claude Code reads the login `claude setup-token` prints
CLI_KEY_ENVS = (SUBSCRIPTION_ENV, "ANTHROPIC_API_KEY")
BASE_ENV = ("PATH", "HOME", "LANG", "TZ")         # what a job or a CLI sees of the server's environment by default
PROVIDER_MODELS = ("model_card", "model_light", "model_synth", "model_ask")


@dataclass
class ProviderConfig:
    """The `[provider]` table: what every server-run job and every Ask uses.
    These keys replace a KB's own, so a KB's config can neither send the
    server's key to another endpoint nor read it under another name."""
    kind: str = "anthropic-sdk"
    base_url: str = ""
    base_url_env: str = ""
    api_key_env: str = ""
    model_card: str = "claude-sonnet-5-5"
    model_light: str = "claude-sonnet-5-5"
    model_synth: str = "claude-sonnet-5-5"
    model_ask: str = "claude-opus-5-5"
    extra_headers: dict = field(default_factory=dict)
    claude_bin: str = "claude"

    def key_env(self) -> str:
        return self.api_key_env or {"openai-compatible": "OPENAI_API_KEY", "claude-cli": SUBSCRIPTION_ENV}.get(
            self.kind, "ANTHROPIC_API_KEY")

    @property
    def subscription(self) -> bool:
        """True when the model calls use one person's Claude subscription."""
        return self.kind == "claude-cli" and self.key_env() == SUBSCRIPTION_ENV

    def overrides(self, key_env: str | None = None) -> dict:
        """The KB config keys this table forces, as dotted keys."""
        out = {"provider.kind": self.kind, "provider.base_url": self.base_url, "provider.base_url_env": self.base_url_env,
               "provider.api_key_env": key_env or self.key_env()}
        out.update({f"provider.{m}": getattr(self, m) for m in PROVIDER_MODELS})
        # Forced even when empty, so a KB's own headers never reach the server's endpoint.
        out["provider.extra_headers"] = dict(self.extra_headers)
        # Which program runs and how it signs in are the server's to choose as well.
        out["provider.claude_bin"] = self.claude_bin
        out["provider.isolation"] = "auto"
        return out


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
    mcp_cache_size: int = 64
    trusted_proxies: list[str] = field(default_factory=list)
    job_database_url: str = ""
    job_database_url_env: str = ""
    mode: str = "token"
    identity_header: str = "X-Auth-Request-Email"
    proxy_secret_header: str = "X-Acadus-Proxy-Secret"
    proxy_secret_env: str = "ACADUS_PROXY_SECRET"
    token_env: str = "ACADUS_SERVER_TOKEN"
    token_user: str = "admin@localhost"
    pat_default_days: int = 90
    pat_max_days: int = 365
    pat_max_per_user: int = 50
    login_rate_per_minute: int = 30
    oidc: OIDCConfig = field(default_factory=OIDCConfig)
    max_concurrent: int = 2
    model_key_env: str = "ACADUS_MODEL_KEY"
    job_timeout_s: float = 21600
    job_pass_env: list[str] = field(default_factory=list)
    max_concurrent_asks: int = 4
    cache_max_record_kb: int = 256
    cache_retention_days: float = 0
    provider: ProviderConfig = field(default_factory=ProviderConfig)
    limit_ask_max_turns: int | None = None
    limit_ask_budget_usd: float | None = None
    limit_ask_timeout_s: float | None = None
    export_branch: str = "main"
    export_debounce_s: float = 60
    export_token_env: str = "ACADUS_EXPORT_TOKEN"
    export_token_user: str = "x-access-token"
    export_ssh_key_file: str = ""
    export_known_hosts_file: str = ""
    export_allow_local: bool = False
    export_ssh_accept_new: bool = False
    export_allowed_prefixes: list[str] = field(default_factory=list)

    # Derived ---------------------------------------------------------------------------
    @property
    def kbs_dir(self) -> Path:
        return self.data_dir / "kbs"

    @property
    def jobs_dir(self) -> Path:
        return self.data_dir / "jobs"

    @property
    def deleted_dir(self) -> Path:
        return self.data_dir / "deleted"

    @property
    def snapshots_dir(self) -> Path:
        return self.data_dir / "snapshots"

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

    def job_db_url(self) -> str:
        """The URL job processes reach the database with: the restricted
        `job_database_url` when set, else the server's own."""
        if self.job_database_url_env:
            url = os.environ.get(self.job_database_url_env) or ""
            if not url:
                raise KBError(f"server.job_database_url_env names {self.job_database_url_env}, which is not set")
            return url
        return self.job_database_url or self.db_url()

    def capped_ask_limits(self, kb) -> dict:
        """The KB's `web.ask_*` values, each lowered to the server's ceiling
        when there is one (the effective value is the smaller of the two)."""
        out = {}
        for key, ceiling, cast in (("web.ask_max_turns", self.limit_ask_max_turns, int),
                                   ("web.ask_budget_usd", self.limit_ask_budget_usd, float),
                                   ("web.ask_timeout_s", self.limit_ask_timeout_s, float)):
            if ceiling is None:
                continue
            own = kb.config.get(key)
            if own not in (None, "") and key == "web.ask_budget_usd":
                own = parse_budget(own, "[web] ask_budget_usd")      # a NaN is never the smaller of the two
            try:
                out[key] = cast(min(cast(own), ceiling)) if own not in (None, "") else cast(ceiling)
            except (TypeError, ValueError):
                raise KBError(f"{key} must be a number, not {own!r} (in the acadus-kb.toml of the knowledge base "
                              f"{kb.root.name!r}); fix it there") from None
        return out

    def trusted_networks(self) -> list:
        return [ipaddress.ip_network(c, strict=False) for c in self.trusted_proxies]

    def secret(self, env: str) -> str | None:
        return os.environ.get(env) or None if env else None

    def secret_env_names(self) -> list[str]:
        """Every variable that holds a server secret; job subprocesses never see them."""
        names = [self.session_secret_env, self.proxy_secret_env, self.token_env, self.oidc.client_secret_env,
                 self.database_url_env, self.job_database_url_env, self.export_token_env, self.model_key_env]
        return [n for n in names if n]

    def base_env(self) -> dict:
        """The part of the server's environment a subprocess may see: `BASE_ENV` and `jobs.pass_env`, never a secret."""
        withheld = set(self.secret_env_names())
        return {k: os.environ[k] for k in (*BASE_ENV, *self.job_pass_env) if k in os.environ and k not in withheld}

    def cli_env(self) -> dict | None:
        """The environment `claude` runs with under `provider.kind = "claude-cli"` (None for the other kinds): the
        base set, the login, and a config folder of its own in the data dir, so neither the settings nor the login of
        the account the server runs as are used."""
        if self.provider.kind != "claude-cli":
            return None
        folder = self.data_dir / "claude"
        folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        env = {**self.base_env(), "CLAUDE_CONFIG_DIR": str(folder), "DISABLE_AUTOUPDATER": "1"}
        key = self.secret(self.model_key_env)
        if key:
            env[self.provider.key_env()] = key
        return env

    def check_payer(self, email: str | None) -> None:
        """Refuses a model call for anyone but the owner of the subscription the server uses. A Claude subscription
        is for its owner's own use, so it never answers another person's request."""
        if self.provider.subscription and (email or "").strip().lower() != self.token_user.strip().lower():
            raise KBError("this server calls Claude through one person's subscription, which only that person may use; "
                          "an API key (provider.api_key_env = \"ANTHROPIC_API_KEY\") serves everyone")

    def check_model(self, email: str | None, what: str = "this") -> None:
        """Everything a model call for `email` needs, as a clear error before any work starts."""
        self.check_payer(email)
        if not self.secret(self.model_key_env):
            raise KBError(f"{what} needs the server's model key in ${self.model_key_env} (jobs.model_key_env)")
        if self.provider.kind == "claude-cli" and shutil.which(self.provider.claude_bin) is None:
            raise KBError(f"{what} needs Claude Code on the server, and {self.provider.claude_bin!r} was not found "
                          "(provider.claude_bin in server.toml)")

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


def check_remote_prefix(prefix: str) -> None:
    """An entry of `export.allowed_remote_prefixes`: a scheme and host (or
    `user@host:`) and a path ending in `/`, so `https://github.com/Org/`
    cannot be matched by `https://github.com/Org-other/...` or
    `https://github.com.example.net/...`."""
    ok = re.fullmatch(r"(https|ssh|file)://[^/\s]*/([^\s]*/)?|[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:([^\s]*/)?", prefix or "")
    if not ok or "/../" in prefix or "/./" in prefix:
        raise KBError(f"export.allowed_remote_prefixes: {prefix!r} must be a scheme, a host, and a path ending in /, "
                      "for example https://github.com/example-org/")
    if prefix.startswith("https://") and not re.match(r"https://[A-Za-z0-9.-]+(:\d+)?/", prefix):
        raise KBError(f"export.allowed_remote_prefixes: {prefix!r} must name a host after https://")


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
    srv, auth, jobs, export, prov, cache, limits = (data.get(k) or {} for k in (
        "server", "auth", "jobs", "export", "provider", "cache", "limits"))
    headers = prov.get("extra_headers") or {}
    if not isinstance(headers, dict) or not all(isinstance(k, str) and isinstance(v, (str, int, float))
                                                for k, v in headers.items()):
        raise KBError("provider.extra_headers in server.toml must be a table of header names to values")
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
        mcp_cache_size=int(srv.get("mcp_cache_size", 64)),
        trusted_proxies=_str_list(srv.get("trusted_proxies"), "server.trusted_proxies"),
        job_database_url=str(srv.get("job_database_url") or ""),
        job_database_url_env=str(srv.get("job_database_url_env") or ""),
        mode=str(auth.get("mode") or "token"),
        identity_header=str(auth.get("identity_header") or "X-Auth-Request-Email"),
        proxy_secret_header=str(auth.get("proxy_secret_header") or "X-Acadus-Proxy-Secret"),
        proxy_secret_env=str(auth.get("proxy_secret_env", "ACADUS_PROXY_SECRET")),
        token_env=str(auth.get("token_env", "ACADUS_SERVER_TOKEN")),
        token_user=str(auth.get("token_user") or "admin@localhost").lower(),
        pat_default_days=int(auth.get("pat_default_days", 90)),
        pat_max_days=int(auth.get("pat_max_days", 365)),
        pat_max_per_user=int(auth.get("pat_max_per_user", 50)),
        login_rate_per_minute=int(auth.get("login_rate_per_minute", 30)),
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
        job_timeout_s=float(jobs.get("timeout_s", 21600)),
        job_pass_env=_str_list(jobs.get("pass_env"), "jobs.pass_env"),
        max_concurrent_asks=max(1, int(jobs.get("max_concurrent_asks", 4))),
        cache_max_record_kb=int(cache.get("max_record_kb", 256)),
        cache_retention_days=float(cache.get("retention_days", 0)),
        provider=ProviderConfig(
            kind=str(prov.get("kind") or "anthropic-sdk"),
            base_url=str(prov.get("base_url") or ""),
            base_url_env=str(prov.get("base_url_env") or ""),
            api_key_env=str(prov.get("api_key_env") or ""),
            extra_headers={str(k): str(v) for k, v in headers.items()},
            claude_bin=str(prov.get("claude_bin") or "claude"),
            **{m: str(prov.get(m) or getattr(ProviderConfig, m)) for m in PROVIDER_MODELS},
        ),
        limit_ask_max_turns=int(limits["ask_max_turns"]) if limits.get("ask_max_turns") is not None else None,
        limit_ask_budget_usd=parse_budget(limits["ask_budget_usd"], "limits.ask_budget_usd") if limits.get("ask_budget_usd") is not None else None,
        limit_ask_timeout_s=float(limits["ask_timeout_s"]) if limits.get("ask_timeout_s") is not None else None,
        export_branch=str(export.get("branch") or "main"),
        export_debounce_s=float(export.get("debounce_s", 60)),
        export_token_env=str(export.get("token_env", "ACADUS_EXPORT_TOKEN")),
        export_token_user=str(export.get("token_user") or "x-access-token"),
        export_ssh_key_file=str(export.get("ssh_key_file") or ""),
        export_known_hosts_file=str(export.get("known_hosts_file") or ""),
        export_allow_local=bool(export.get("allow_local", False)),
        export_ssh_accept_new=bool(export.get("ssh_accept_new", False)),
        export_allowed_prefixes=_str_list(export.get("allowed_remote_prefixes"), "export.allowed_remote_prefixes"),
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
    for cidr in cfg.trusted_proxies:
        try:
            ipaddress.ip_network(cidr, strict=False)
        except ValueError:
            raise KBError(f"server.trusted_proxies: {cidr!r} is not an address or a CIDR such as 10.0.0.0/8")
    if cfg.mcp_cache_size < 1:
        raise KBError("server.mcp_cache_size must be at least 1")
    if cfg.session_hours <= 0:
        raise KBError("server.session_hours must be positive")
    if cfg.pat_max_per_user < 1 or cfg.login_rate_per_minute < 1:
        raise KBError("auth.pat_max_per_user and auth.login_rate_per_minute must be at least 1")
    if cfg.job_timeout_s <= 0:
        raise KBError("jobs.timeout_s must be positive")
    if not 1 <= cfg.cache_max_record_kb <= 4096 or cfg.cache_retention_days < 0:
        raise KBError("cache.max_record_kb must be from 1 to 4096 and cache.retention_days must not be negative")
    p = cfg.provider
    if p.kind not in PROVIDER_KINDS:
        raise KBError(f"provider.kind in server.toml must be one of {', '.join(PROVIDER_KINDS)}, not {p.kind!r}")
    if p.kind == "claude-cli":
        if p.key_env() not in CLI_KEY_ENVS:
            raise KBError(f"provider.kind = \"claude-cli\" in server.toml needs provider.api_key_env to be "
                          f"{' or '.join(CLI_KEY_ENVS)}, not {p.key_env()!r}")
        if p.base_url or p.base_url_env or p.extra_headers:
            raise KBError("provider.kind = \"claude-cli\" in server.toml takes no provider.base_url, base_url_env, or extra_headers")
        if not cfg.model_key_env:
            raise KBError("provider.kind = \"claude-cli\" needs jobs.model_key_env")
    if p.subscription:
        if cfg.mode != "token":
            raise KBError(f"a Claude subscription ({SUBSCRIPTION_ENV}) needs auth.mode = \"token\", because only its owner may "
                          "use it; set provider.api_key_env = \"ANTHROPIC_API_KEY\" to use an API key")
        clash = [n for n in cfg.job_pass_env if n.startswith(("ANTHROPIC_", "CLAUDE_CODE_"))]
        if clash:
            raise KBError(f"jobs.pass_env names {', '.join(clash)}, which would replace the Claude subscription "
                          "the server uses; remove it")
    if p.kind == "openai-compatible" and not (p.base_url or p.base_url_env):
        raise KBError("provider.kind = \"openai-compatible\" in server.toml needs provider.base_url or provider.base_url_env")
    for key, value in (("ask_max_turns", cfg.limit_ask_max_turns), ("ask_budget_usd", cfg.limit_ask_budget_usd),
                       ("ask_timeout_s", cfg.limit_ask_timeout_s)):
        if value is not None and value <= 0:
            raise KBError(f"limits.{key} in server.toml must be positive")
    for name in (p.api_key_env, p.base_url_env, *cfg.job_pass_env):
        if name and not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name):
            raise KBError(f"{name!r} is not an environment variable name")
    if cfg.export_debounce_s < 0:
        raise KBError("export.debounce_s must not be negative")
    for prefix in cfg.export_allowed_prefixes:
        check_remote_prefix(prefix)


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
    if cfg.provider.kind == "claude-cli" and shutil.which(cfg.provider.claude_bin) is None:
        warnings.append(f"Claude Code ({cfg.provider.claude_bin!r}, provider.claude_bin) was not found: "
                        "jobs and Ask that call a model will fail")
    return warnings


def write_template(path: Path, data_dir: str = "data", mode: str = "token") -> bool:
    if path.exists():
        return False
    if mode not in AUTH_MODES:
        raise KBError(f"--auth must be one of {', '.join(AUTH_MODES)}")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(TEMPLATE.format(data_dir=data_dir.replace("\\", "/"), mode=mode), encoding="utf-8")
    return True
