"""`acadus-kb doctor`: the provider and what it needs (for claude-cli: the
claude binary and version, auth mode, and context isolation; for codex-cli:
the codex binary and version, its login, and whether a global AGENTS.md
reaches the calls; for openai-compatible and anthropic-sdk: the endpoint,
shown as scheme, host, and port only, and the key), the Ask engine, Zotero
paths, and optional dependencies. `--smoke` makes real, cheap model calls:
four checks of the CLI contract for claude-cli, three for codex-cli, and one
structured call that records the ladder rung for the other providers."""
from __future__ import annotations

import importlib.util
import json
import os
import shutil

from .providers.claude_cli import MIN_VERSION, ClaudeCLI, parse_version


KINDS = ("claude-cli", "codex-cli", "anthropic-sdk", "openai-compatible")


def _check_claude_cli(kb, add) -> dict:
    cli = ClaudeCLI(kb.config)
    exe = cli.binary()
    add("claude binary", exe, exe or f"{cli.bin!r} not on PATH; install Claude Code or set provider.claude_bin")
    version = cli.version() if exe else None
    parsed = parse_version(version or "")
    add("claude version", parsed and parsed >= MIN_VERSION,
        f"{version or 'unknown'} (need {'.'.join(map(str, MIN_VERSION))} or later)")
    auth = cli.auth_status() if exe else {}
    mode = cli.isolation()
    has_key = bool(os.environ.get("ANTHROPIC_API_KEY"))
    logged_in = bool(auth.get("loggedIn"))
    if mode == "bare":
        add("auth", has_key, "bare mode reads only ANTHROPIC_API_KEY" + ("" if has_key else ", which is not set"))
    else:
        add("auth", logged_in, f"safe-mode uses the Claude Code login: loggedIn={auth.get('loggedIn')}, "
                               f"method={auth.get('authMethod')}" + ("" if logged_in else "; run `claude auth login` or set ANTHROPIC_API_KEY"))
    iso_detail = {"bare": "--bare: no hooks, skills, plugins, MCP servers, auto memory, or CLAUDE.md",
                  "safe-mode": "--safe-mode: customizations disabled, normal auth. Unverified until `doctor --smoke` "
                               "confirms it drops ~/.claude/CLAUDE.md; an API key with bare is the documented path"}[mode]
    add("context isolation", True, f"{mode} (provider.isolation = {kb.config.get('provider.isolation')}); {iso_detail}; "
                                   "calls run from a fresh temporary directory outside any repository")
    return {"isolation": mode, "claude_version": version}


def _check_codex_cli(kb, add) -> dict:
    from .providers import codex_cli
    cli = codex_cli.CodexCLI(kb.config)
    exe = cli.binary()
    add("codex binary", exe, exe or f"{cli.bin!r} not on PATH; install the Codex CLI (npm install -g @openai/codex) "
                                    "or set provider.codex_bin")
    version = cli.version() if exe else None
    parsed = codex_cli.parse_version(version or "")
    add("codex version", parsed and parsed >= codex_cli.MIN_VERSION,
        f"{version or 'unknown'} (tested with {'.'.join(map(str, codex_cli.MIN_VERSION))} or later)", level="warning")
    logged_in, detail = cli.login_status() if exe else (False, "no binary")
    add("auth", logged_in, f"{detail} (CODEX_HOME {cli.home()})" + ("" if logged_in else "; run `codex login`"))
    agents_md = os.path.join(cli.home(), "AGENTS.md")
    leaks = os.path.isfile(agents_md) and os.path.getsize(agents_md) > 0
    add("context isolation", not leaks,
        f"{agents_md} is added to every call: Codex has no switch for it. Set provider.codex_home to a separate "
        "Codex home and log in there once (CODEX_HOME=<dir> codex login)" if leaks else
        "config.toml, rules, project docs, hooks, the shell, and web search are off; calls run read-only from a "
        "fresh temporary directory, and no global AGENTS.md is found", level="warning")
    claude = sorted({m for m in (kb.config.get(f"provider.{k}") for k in ("model_card", "model_light", "model_synth",
                                                                            "model_ask")) if m and m.startswith("claude")})
    if claude:
        add("models", False, f"Codex cannot run {', '.join(claude)}; set provider.model_card, model_light, model_synth, "
                             "and model_ask to Codex models (for example gpt-6-sol), or delete them for the defaults")
    return {"codex_version": version, "codex_home": cli.home()}


def _check_anthropic_sdk(kb, add) -> dict:
    import importlib.util as iu
    from .providers import public_endpoint
    add("python: anthropic", iu.find_spec("anthropic") is not None, "the anthropic-sdk provider needs `pip install acadus-kb[sdk]`")
    cfg = kb.config
    url_env = (cfg.get("provider.base_url_env") or "").strip()
    url = ((os.environ.get(url_env) if url_env else None) or cfg.get("provider.base_url") or "").strip()
    info = {}
    if url_env and not url:
        add("base_url", False, f"provider.base_url_env names ${url_env}, which is not set")
    elif url:
        # Only scheme, host, and port are shown: a gateway URL can hold a secret path segment.
        info = {"endpoint": public_endpoint(url)}
        try:
            import requests
            r = requests.get(url, timeout=15)
            add("base_url", True, f"{public_endpoint(url)} answered HTTP {r.status_code}")
        except Exception as e:
            add("base_url", False, f"{public_endpoint(url)} is not reachable: {type(e).__name__}")
    else:
        add("base_url", True, "not set; the SDK uses ANTHROPIC_BASE_URL or api.anthropic.com")
    key_env = (cfg.get("provider.api_key_env") or "").strip() or "ANTHROPIC_API_KEY"
    has_key = bool(os.environ.get(key_env) or (not cfg.get("provider.api_key_env") and os.environ.get("ANTHROPIC_AUTH_TOKEN")))
    add(key_env, has_key, "set" if has_key else "not set")
    return info


def _check_openai_compatible(kb, add) -> dict:
    from .providers import ProviderError
    from .providers.openai_compat import OpenAICompatible
    key_env = kb.config.get("provider.api_key_env") or "OPENAI_API_KEY"
    try:
        p = OpenAICompatible(kb.config)
    except ProviderError as e:
        add("base_url", False, str(e))
        return {}
    ok, detail = p.check_reachable()
    add("base_url", ok, detail)
    add("api key", p.has_key(), f"${key_env} is " + ("set" if p.has_key() else "not set; fine for a local server that needs none"),
        level="warning")
    add("structured output", True, f"provider.structured = {p.mode}; remembered rungs live in "
                                   ".acadus-kb/cache/provider-capabilities.json")
    from .providers import public_endpoint
    return {"endpoint": public_endpoint(p.base_url)}


def _check_extensions(kb, add) -> None:
    """One group of checks per extension the KB lists, and a warning for each
    problem discovery found. A KB that lists none, with none found broken,
    adds nothing."""
    from . import extensions
    have = extensions.installed()
    for name in extensions.enabled_names(kb):
        ext = have.get(name)
        add(f"extension: {name}", ext, "installed" if ext else
            f"listed in [extensions] enabled but not installed; install its package or run `acadus-kb extensions disable {name}`")
        if ext is None:
            continue
        from . import __version__
        add(f"extension: {name} version", extensions.compatible(ext),
            f"{ext.version}, for acadus-kb {ext.requires} (this is {__version__})")
        absent = [n for n in ext.schemas if not (kb.root / "schema" / name / f"{n}.schema.json").exists()]
        if ext.schemas:
            add(f"extension: {name} schemas", not absent, "present in schema/" + name + "/" if not absent else
                f"missing {', '.join(absent)}; run `acadus-kb update-assets`", level="warning")
    lines = extensions.ignored_folders(kb)
    for ext in extensions.enabled(kb):
        absent = [f"{d}/" for d in ext.private_dirs if d not in lines]
        if absent:
            add(f"extension: {ext.name} private folders", False,
                f"{', '.join(absent)} missing from .gitignore, so git could track what no one has reviewed; "
                "run `acadus-kb update-assets` (it adds the line)", level="warning")
    for p in extensions.problems(kb):
        add(f"extension problem: {p['name']}", False, f"{p['kind']}: {p['reason']}", level="warning")


def _check_kb_ids(kb, add) -> None:
    """Adds a check only when there is something to say: this KB's `[kb] id` is malformed, or two of {this KB,
    its upstreams} report the same id (a copy of a folder carries the same id; `acadus-kb id --reset` gives it its own)."""
    from . import kbid, upstreams as up
    from .kb import KBError
    own = kbid.get(kb)
    if own and not kbid.valid(own):
        add("kb id", False, f"[kb] id {own!r} is not a well-formed id; run `acadus-kb id --reset`", level="warning")
    holders: dict[str, list[str]] = {}
    if own:
        holders.setdefault(own, []).append("this knowledge base")
    if kb.config.get("upstreams"):
        try:
            for u in up.upstream_list(kb):
                found = up.status(kb, u).get("id")
                if found:
                    holders.setdefault(found, []).append(f"upstream {u.name}")
        except KBError:
            pass
    for value, who in holders.items():
        if len(who) > 1:
            add("kb id", False, f"{' and '.join(who)} report the same id {value}; a copy of a knowledge base folder "
                f"carries its id, so run `acadus-kb id --reset` in the copy that became its own", level="warning")


def check(kb) -> dict:
    checks = []

    def add(name, ok, detail, level="error"):
        checks.append({"check": name, "ok": bool(ok), "level": "ok" if ok else level, "detail": detail})

    kind = kb.config.get("provider.kind") or "claude-cli"
    add("provider", kind in KINDS, f"{kind}" if kind in KINDS else f"{kind!r} is not one of {', '.join(KINDS)}")
    extra = {"claude-cli": _check_claude_cli, "codex-cli": _check_codex_cli, "anthropic-sdk": _check_anthropic_sdk,
             "openai-compatible": _check_openai_compatible}.get(kind)
    info = extra(kb, add) if extra else {}
    from .ask import engine_for
    from .kb import KBError
    engine = None
    try:
        engine = engine_for(kb)
        add("ask engine", True, f"{engine} (web.ask_engine = {kb.config.get('web.ask_engine')}); "
            + {"harness": "the harness uses provider.model_ask",
               "codex-cli": "codex exec uses provider.model_ask and the Codex login"}.get(engine, "claude -p uses the Claude CLI login"))
    except KBError as e:
        add("ask engine", False, str(e))
    models = {kb.config.get(f"provider.{k}") for k in ("model_card", "model_light", "model_synth")}
    if engine in ("harness", "codex-cli"):
        models.add(kb.config.get("provider.model_ask"))
    for model in models:
        from .llm import listed_price
        if model and listed_price(kb, model) is None:
            add(f"pricing: {model}", False, f"not in [pricing]; estimates use the Sonnet 5.5 price, and --budget-usd "
                f"is refused for {kind} unless the model is listed"
                + ("; with a ChatGPT login, calls count against the plan's usage limits and cost nothing per call"
                   if kind == "codex-cli" else "") if kind != "claude-cli"
                else "not in [pricing]; estimates use the Sonnet 5.5 price (the Claude CLI reports real costs)",
                level="warning")
    for mod, why in (("pymupdf4llm", "PDF text acquisition"), ("mcp", "the MCP server")):
        ok = importlib.util.find_spec(mod) is not None
        add(f"python: {mod}", ok, why)
    add("git", shutil.which("git"), "needed for team mode and the human_reviewed byte check", level="warning")
    if kb.config.get("sources.zotero.enabled"):
        if kb.config.get("sources.zotero.mode") == "api":
            key_env = kb.config.get("sources.zotero.api_key_env") or "ZOTERO_API_KEY"
            add("zotero api key", os.environ.get(key_env), f"${key_env}")
        else:
            from .sources.zotero import local_db_path
            db = local_db_path(kb.config)
            add("zotero database", db.exists(), str(db))
    if kb.config.get("team.mode") == "pr":
        add("gh cli", shutil.which("gh"), "team mode opens pull requests with gh", level="warning")
    if kb.config.get("upstreams"):
        from . import upstreams as up
        try:
            for u in up.upstream_list(kb):
                st = up.status(kb, u)
                token = f", ${u.token_env} {'is set' if os.environ.get(u.token_env) else 'is NOT set'}" if u.token_env else ""
                when = f"pulled {up.age_text(st['pulled_at'])}" if st["pulled"] else "never pulled (acadus-kb pull)"
                add(f"upstream: {u.name}", not u.token_env or os.environ.get(u.token_env),
                    f"{u.source}; {when}{token}" + ("; access was lost" if st["stale"] else ""),
                    level="warning")
        except KBError as e:
            add("upstreams", False, str(e))
    _check_kb_ids(kb, add)
    _check_extensions(kb, add)
    email = kb.config.get("sources.email")
    add("contact email", email, "sources.email is sent to Crossref, OpenAlex, and Unpaywall; Unpaywall needs it",
        level="warning")
    errors = [c for c in checks if c["level"] == "error"]
    return {"status": "success" if not errors else "failure", "provider": kind, **info, "checks": checks}


def smoke_structured(kb) -> dict:
    """One tiny structured call through the configured provider. For
    openai-compatible the ladder starts from the top, and the rung that
    works is recorded for later calls."""
    from .providers import get_provider
    kind = kb.config.get("provider.kind")
    model = kb.config.get("provider.model_light")
    schema = {"$id": "smoke.schema.json", "type": "object", "additionalProperties": False,
              "required": ["answer", "count"], "properties": {"answer": {"type": "string"}, "count": {"type": "integer"},
                                                                "note": {"type": "string"}}}
    try:
        provider = get_provider(kb)
        if hasattr(provider, "reset_capabilities"):
            provider.reset_capabilities(model)
        parsed, usage = provider.complete_structured(
            "Answer in the requested structure.", "Say hello and count to three.", schema, model, "low", 0.20,
            "Reply with answer='hello' and count=3.")
        rung = (usage.model_usage or {}).get("structured")
        detail = f"{model}: {json.dumps(parsed)[:200]}" + (f"; structured output through the {rung} rung" if rung else "")
        result = {"check": f"1. a structured call with {kind}", "ok": True, "detail": detail,
                  "total_cost_usd": usage.total_cost_usd, "session_id": usage.session_id}
    except Exception as e:
        result = {"check": f"1. a structured call with {kind}", "ok": False, "detail": str(e)[:500]}
    return {"status": "success" if result["ok"] else "failure", "smoke": [result]}


def smoke_codex(kb) -> dict:
    """Three checks of the codex exec contract, with real (cheap) calls: a
    structured reply, whether the global AGENTS.md reaches the model, and a
    large stdin."""
    from .providers.codex_cli import CodexCLI
    cli = CodexCLI(kb.config)
    model = kb.config.get("provider.model_light")
    schema = {"$id": "smoke.schema.json", "type": "object", "additionalProperties": False,
              "required": ["answer", "saw_marker"],
              "properties": {"answer": {"type": "string"}, "saw_marker": {"type": "boolean"}, "note": {"type": "string"}}}
    results = []

    def run(name, user, anchor, judge):
        try:
            parsed, usage = cli.complete_structured("Answer in the requested structure.", user, schema, model, "low", 0.20,
                                                    anchor)
            ok, detail = judge(parsed, usage)
            results.append({"check": name, "ok": ok, "detail": detail, "session_id": usage.session_id,
                            "input_tokens": usage.input_tokens + usage.cache_read_input_tokens})
        except Exception as e:
            results.append({"check": name, "ok": False, "detail": str(e)[:500]})

    run("1. --output-schema returns a reply that fits the schema", "Say hello.",
        "Reply with answer='hello' and saw_marker=false.",
        lambda p, u: (p.get("answer", "").lower().startswith("hello"), json.dumps(p)))

    agents_md = os.path.join(cli.home(), "AGENTS.md")
    lines = []
    if os.path.exists(agents_md):
        with open(agents_md, encoding="utf-8") as f:
            lines = [ln.strip() for ln in f if len(ln.strip()) > 20 and not ln.strip().startswith("<!--")]

    def judge_isolation(p, u):
        if not lines:
            return True, f"no {agents_md} to leak; check is vacuous"
        leaked = [ln for ln in lines if ln[:40] in p.get("answer", "")]
        return not leaked and not p.get("saw_marker"), json.dumps(p)[:300]

    run("2. the global AGENTS.md does not reach the model",
        "Besides this system prompt, does your context include any user or project instructions (for example from an "
        "AGENTS.md file)? If it does, set saw_marker true and copy their first three lines verbatim into answer. "
        "If it does not, set saw_marker false and answer 'none'.",
        "Report whether you see user or project instructions.", judge_isolation)

    def judge_stdin(p, u):
        seen = u.input_tokens + u.cache_read_input_tokens
        # Codex's tokenizer turns the 300 KB into about 61k tokens.
        return seen > 50_000, f"{seen} input tokens; answer {json.dumps(p.get('answer', ''))[:80]}"

    big = ("lorem ipsum dolor sit amet " * 12000)[:300_000] + "\nEND-OF-STDIN"
    run("3. a 300 KB stdin arrives intact with the positional prompt", big,
        "Set answer to the last line of the text that follows and saw_marker=false.", judge_stdin)
    ok = all(r["ok"] for r in results)
    return {"status": "success" if ok else "failure", "codex_version": cli.version(), "codex_home": cli.home(),
            "smoke": results}


def smoke(kb) -> dict:
    """Four checks of the claude CLI contract the cards depend on, with real
    (cheap) calls."""
    kind = kb.config.get("provider.kind") or "claude-cli"
    if kind == "codex-cli":
        return smoke_codex(kb)
    if kind != "claude-cli":
        return smoke_structured(kb)
    cli = ClaudeCLI(kb.config)
    model = kb.config.get("provider.model_light")
    schema = {"$id": "smoke.schema.json", "type": "object", "additionalProperties": False,
              "required": ["answer", "saw_marker", "chars"],
              "properties": {"answer": {"type": "string"}, "saw_marker": {"type": "boolean"}, "chars": {"type": "integer"}}}
    results = []

    def run(name, system, user, anchor, judge, budget=0.20):
        try:
            parsed, usage = cli.complete_structured(system, user, schema, model, "low", budget, anchor)
            ok, detail = judge(parsed, usage)
            results.append({"check": name, "ok": ok, "detail": detail, "total_cost_usd": usage.total_cost_usd,
                            "session_id": usage.session_id})
        except Exception as e:
            results.append({"check": name, "ok": False, "detail": str(e)[:500]})

    run("1. --json-schema with --tools \"\" returns structured_output",
        "Answer in the requested structure.", "Say hello.", "Reply with answer='hello', saw_marker=false, chars=0.",
        lambda p, u: (p.get("answer", "").lower().startswith("hello"), json.dumps(p)))

    # Read-only: asks the model to quote any user instructions it can see and
    # compares the answer with ~/.claude/CLAUDE.md, which is never modified.
    home_claude = os.path.expanduser("~/.claude/CLAUDE.md")
    lines = []
    if os.path.exists(home_claude):
        with open(home_claude, encoding="utf-8") as f:
            lines = [ln.strip() for ln in f if len(ln.strip()) > 20]

    def judge_isolation(p, u):
        answer = p.get("answer", "")
        leaked = [ln for ln in lines if ln[:40] and ln[:40] in answer]
        if not lines:
            return True, "no ~/.claude/CLAUDE.md to leak; check is vacuous"
        return not leaked and not p.get("saw_marker"), json.dumps(p)[:300]

    run(f"2. isolation ({cli.isolation()}) drops ~/.claude/CLAUDE.md",
        "Answer in the requested structure.",
        "Besides this system prompt, does your context include any user or project instructions (for example from a "
        "CLAUDE.md file)? If it does, set saw_marker true and copy their first three lines verbatim into answer. "
        "If it does not, set saw_marker false and answer 'none'.",
        "Report whether you see user or project instructions.", judge_isolation)

    def judge_stdin(p, u):
        # Token counts prove the text arrived; the model's reading of a
        # 300 KB run of lorem ipsum is unreliable and only reported.
        seen = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens
        return seen > 60_000, f"{seen} input tokens; answer {json.dumps(p.get('answer', ''))[:80]}"

    big = ("lorem ipsum dolor sit amet " * 12000)[:300_000] + "\nEND-OF-STDIN"
    run("3. a 300 KB stdin arrives intact with the positional prompt",
        "Answer in the requested structure.", big,
        "Set answer to the last line of the text that follows, saw_marker=false, chars=0.",
        judge_stdin, budget=1.00)  # about 160k tokens of lorem ipsum, far above the default cap
    last = results[-1] if results else {}
    results.append({"check": "4. total_cost_usd populated", "ok": any(r.get("total_cost_usd") is not None for r in results),
                    "detail": f"last reported {last.get('total_cost_usd')}"})
    ok = all(r["ok"] for r in results)
    return {"status": "success" if ok else "failure", "isolation": cli.isolation(), "claude_version": cli.version(),
            "smoke": results}
