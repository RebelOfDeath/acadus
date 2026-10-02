"""`acadus-kb doctor`: the claude binary and version, auth mode, context
isolation, Zotero paths, and optional dependencies. `--smoke` runs four
checks of the CLI contract with real model calls."""
from __future__ import annotations

import importlib.util
import json
import os
import shutil

from .providers.claude_cli import MIN_VERSION, ClaudeCLI, parse_version


def check(kb) -> dict:
    checks = []

    def add(name, ok, detail, level="error"):
        checks.append({"check": name, "ok": bool(ok), "level": "ok" if ok else level, "detail": detail})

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
    add("provider", kb.config.get("provider.kind") in ("claude-cli", "anthropic-sdk"), kb.config.get("provider.kind"))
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
    email = kb.config.get("sources.email")
    add("contact email", email, "sources.email is sent to Crossref, OpenAlex, and Unpaywall; Unpaywall needs it",
        level="warning")
    errors = [c for c in checks if c["level"] == "error"]
    return {"status": "success" if not errors else "failure", "isolation": mode, "claude_version": version,
            "checks": checks}


def smoke(kb) -> dict:
    """Four checks of the claude CLI contract the cards depend on, with real
    (cheap) calls."""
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
