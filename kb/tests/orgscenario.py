"""Scaffolding for the org scenario (tests/test_org_scenario.py): a real
`acadus-kb serve server` process in OIDC mode against the fake issuer, a
scripted model endpoint that every model call reaches (server jobs, Ask, and
bob's laptop alike), the papers the org reads, and small HTTP helpers.

Nothing here reaches a real model or a real external service: the hosted
knowledge bases run with `network.offline = true`, and every model call goes
to `ModelEndpoint`, an OpenAI-compatible stand-in on a local port that
answers structured calls from `FakeModel` and chat turns from a script."""
from __future__ import annotations

import copy
import json
import os
import signal
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

import requests
from cachehelpers import filler
from fake_oidc import FakeIssuer
from fake_openai import FakeOpenAI
from helpers import FakeModel, make_pdf

DOMAIN = "jb.example"
PEOPLE = ("alice", "bob", "carol", "dave", "root")
EMAIL = {n: f"{n}@{DOMAIN}" for n in PEOPLE}
ERIN = "erin@elsewhere.example"
OIDC_SECRET = "oidc-client-secret-for-the-org-scenario"
SESSION_SECRET = "session-secret-for-the-org-scenario-0123"
SERVER_MODEL_KEY = "sk-server-model-key-org-scenario-7f3a"
BOB_MODEL_KEY = "sk-bob-laptop-model-key-org-scenario-11c2"
ACTIVE = ("queued", "running")


def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


# The papers -----------------------------------------------------------------------------------

def _sections(intro: str, method: str, results: str, seed: int, extra: dict | None = None) -> dict[str, str]:
    s = {
        "Abstract": intro.split(". ")[0] + ". " + filler(seed, 90),
        "1 Introduction": intro + " " + filler(seed + 1),
        "2 Method": method + " " + filler(seed + 2),
        "3 Results": results + " " + filler(seed + 3),
        "4 Limitations": "The sample limits how far the findings generalize. " + filler(seed + 4, 90),
    }
    s.update(extra or {})
    return s


# Each paper: what its PDF says, and what the scripted model answers for its card (keyed by a title word).
PAPERS = {
    "trust": {
        "title": "Trust Calibration in AI Code Assistants: A Field Study",
        "authors": ["Mira Okafor", "Jonas Lind"], "arxiv": "2403.04567",
        "intro": "Trust calibration describes how well reliance on a code assistant matches its actual reliability.",
        "method": "We observed forty professional developers at two companies for six weeks.",
        "results": "Developers accepted incorrect completions in 38 percent of observed sessions.",
        "seed": 11,
    },
    "review": {
        "title": "Reading Between the Lines: How Developers Review LLM-Generated Pull Requests",
        "authors": ["Priya Raman", "Tomas Berg"], "arxiv": "2404.01122",
        "intro": "Review of generated code asks reviewers to judge changes they did not write and cannot ask about.",
        "method": "We analysed 1,204 pull requests from nine open-source projects that label generated changes.",
        "results": "Generated pull requests received fewer review comments and were merged faster than human ones.",
        "seed": 23,
    },
    "retrieval": {
        "title": "Retrieval-Augmented Code Completion for Large Repositories",
        "authors": ["Wei Zhang", "Lena Fischer"], "arxiv": "2405.03344",
        "intro": "Retrieval-augmented generation conditions a code model on snippets fetched from the same repository.",
        "method": "We trained a 1.3B parameter model and evaluated it on 40 Java and Python repositories.",
        "results": "Retrieval raised exact-match accuracy from 31 to 44 percent on cross-file completions.",
        "seed": 37,
    },
    # bob's own papers, on his laptop.
    "pairing": {
        "title": "Calibrated Reliance on Pair-Programming Bots in Student Teams",
        "authors": ["Bob Example"], "arxiv": None, "doi": "10.5555/bob.2026.1",
        "intro": "Trustworthy collaboration is the match between how much students lean on a bot and how often it is right.",
        "method": "Twenty-four student teams used a pair-programming bot for one semester.",
        "results": "Teams that saw the bot's confidence relied on it less when it was wrong.",
        "seed": 51,
    },
    "provenance": {
        "title": "Prompt Provenance for Auditable Code Generation",
        "authors": ["Bob Example", "Ana Costa"], "arxiv": None, "doi": "10.5555/bob.2026.2",
        "intro": "Prompt provenance records which prompt, model, and context produced each generated line of code.",
        "method": "We instrumented an IDE plugin to log provenance for 3,000 generated snippets.",
        "results": "Provenance logs let auditors trace 92 percent of defects to the prompt that caused them.",
        "seed": 67,
    },
    "drift": {
        "title": "Assistant Latency and Developer Flow in Long Editing Sessions",
        "authors": ["Kai Moreau"], "arxiv": "2406.07788",
        "intro": "Flow interruptions occur when an assistant answers more slowly than a developer types.",
        "method": "We replayed 300 hours of editing sessions with latencies from 50 to 800 milliseconds.",
        "results": "Above 300 milliseconds developers ignored most suggestions.",
        "seed": 79,
    },
}
V2_APPENDIX = {"5 Appendix: Replication": "We replicated the field study with a third company and twelve more developers. "
               + filler(91, 60)}

HUMAN_AI = "Human-AI interaction"
SPECS = {
    "Calibration in AI Code": {
        "concepts": [{"label": "Trust calibration", "needle": "Trust calibration describes", "relation": "introduces",
                      "definition": "How well a developer's reliance on an assistant matches the assistant's reliability.",
                      "parents": [HUMAN_AI]}],
        "claims": [{"text": "Developers accepted incorrect completions in 38% of sessions.", "needle": "Developers accepted incorrect",
                    "strength": "reported-statistic"},
                   {"text": "The study observed forty developers.", "needle": "We observed forty"}],
        "challenges": [{"label": "Over-reliance on code assistants", "stance": "raises", "needle": "Developers accepted incorrect",
                        "statement": "Developers accept wrong suggestions.", "about": ["Trust calibration"]}],
    },
    "Pull Requests": {
        "concepts": [{"label": "Code review", "needle": "Review of generated code", "relation": "evaluates",
                      "definition": "Inspection of a code change by someone other than its author.", "parents": [HUMAN_AI]}],
        "claims": [{"text": "Generated pull requests got fewer comments.", "needle": "Generated pull requests received"},
                   {"text": "The sample was 1,204 pull requests.", "needle": "We analysed 1,204"}],
    },
    "Retrieval-Augmented": {
        "concepts": [{"label": "Retrieval-augmented generation", "needle": "Retrieval-augmented generation conditions",
                      "relation": "applies", "definition": "Conditioning a model on retrieved context.",
                      "parents": ["Machine learning for code"]}],
        "claims": [{"text": "Retrieval raised exact match from 31 to 44 percent.", "needle": "Retrieval raised exact-match",
                    "strength": "reported-statistic"}],
    },
    "Pair-Programming": {
        "concepts": [{"label": "Trustworthy collaboration", "needle": "Trustworthy collaboration is the match", "relation": "introduces",
                      "definition": "The match between how much people lean on a tool and how often it is right.",
                      "parents": [HUMAN_AI]}],
        "claims": [{"text": "Showing confidence reduced reliance on wrong answers.", "needle": "Teams that saw the bot"}],
    },
    "Provenance": {
        "concepts": [{"label": "Prompt provenance", "needle": "Prompt provenance records", "relation": "introduces",
                      "definition": "A record of the prompt, model, and context behind generated code.",
                      "parents": [HUMAN_AI]}],
        "claims": [{"text": "Provenance traced 92% of defects.", "needle": "Provenance logs let auditors",
                    "strength": "reported-statistic"}],
    },
    "Latency": {
        "claims": [{"text": "Above 300 ms suggestions were ignored.", "needle": "Above 300 milliseconds"}],
    },
}


def paper_pdf(folder: Path, key: str, version: int = 1, doi: str | None = None, arxiv: bool = True,
              extra: dict | None = None, name: str | None = None) -> Path:
    """The PDF of one of PAPERS. `version` sets the arXiv stamp on the first
    page; `arxiv=False` leaves the stamp off (a journal version), and `doi`
    prints a DOI line."""
    p = PAPERS[key]
    affiliation = "Example Research Lab, Amsterdam, Netherlands"
    if arxiv and p.get("arxiv"):
        affiliation += f"  arXiv:{p['arxiv']}v{version} [cs.SE]"
    return make_pdf(folder / f"{name or key}.pdf", p["title"], p["authors"],
                    _sections(p["intro"], p["method"], p["results"], p["seed"], extra), doi=doi or p.get("doi"),
                    affiliation=affiliation)


# The model endpoint ---------------------------------------------------------------------------

def stage_of(schema: dict) -> str:
    props = schema.get("properties") or {}
    if "decisions" in props:
        items = (props["decisions"].get("items") or {}).get("properties") or {}
        return "map" if "matches" in items else "adjudicate"
    for key, stage in (("claims", "card"), ("completions", "complete"), ("links", "claim_links"),
                       ("established", "synth_concept"), ("narrative", "synth_challenge"), ("opening", "brief")):
        if key in props:
            return stage
    raise AssertionError(f"unknown schema {sorted(props)}")


def structured_schema(body: dict) -> dict | None:
    if "response_format" in body:
        return body["response_format"]["json_schema"]["schema"]
    tools = body.get("tools") or []
    if len(tools) == 1 and tools[0]["function"]["name"] == "emit_result":
        return tools[0]["function"]["parameters"]
    return None


class ModelEndpoint(FakeOpenAI):
    """Structured calls go to `FakeModel` (the same answers the rest of the
    suite uses); chat calls (the Ask harness) take the next turn of
    `chat_script`. `hold()` makes card calls wait until `release()`, for a
    job that must still be running when the server stops."""

    def __init__(self, model: FakeModel):
        super().__init__()
        self.model = model
        self.chat_script: list = []
        self._go = threading.Event()
        self._go.set()
        self.waiting = threading.Event()
        self.errors: list[str] = []

    def hold(self) -> None:
        self.waiting.clear()
        self._go.clear()

    def release(self) -> None:
        self._go.set()

    def handle(self, path, headers, body):
        schema = structured_schema(body)
        if schema is None:
            with self._lock:
                self.requests.append({"path": path, "headers": headers, "body": body})
                n = len(self.requests)
            proxy = copy.copy(self)
            proxy.chat_turns = self.chat_script
            return FakeOpenAI._chat(proxy, n, headers, body)
        stage = stage_of(schema)
        if stage == "card" and not self._go.is_set():
            self.waiting.set()
            self._go.wait(120)
        anchor, _, user = body["messages"][1]["content"].partition("\n\n")
        with self._lock:
            self.requests.append({"path": path, "headers": headers, "body": body, "stage": stage})
            n = len(self.requests)
        try:
            answer = self.model(stage, body["messages"][0]["content"], user, schema, anchor)
        except Exception as e:  # shown in the job log as the endpoint's error
            self.errors.append(f"{stage}: {type(e).__name__}: {e}")
            return self._error(500, f"scripted model failed: {type(e).__name__}: {e}", headers)
        text = json.dumps(answer)
        message: dict = {"role": "assistant", "content": text}
        if "response_format" not in body:
            message = {"role": "assistant", "content": None, "tool_calls": [
                {"id": "call_1", "type": "function", "function": {"name": "emit_result", "arguments": text}}]}
        return 200, {"id": f"chatcmpl-{n}", "choices": [{"index": 0, "message": message, "finish_reason": "stop"}],
                     "usage": {"prompt_tokens": 1000, "completion_tokens": 100, "total_tokens": 1100}}, {}

    def calls(self, stage: str | None = None, key: str | None = None) -> list[dict]:
        """Requests of one stage, made with one key (server jobs use the server's)."""
        with self._lock:
            reqs = list(self.requests)
        return [r for r in reqs if (stage is None or r.get("stage") == stage)
                and (key is None or r["headers"].get("authorization") == f"Bearer {key}")]


# The server process ---------------------------------------------------------------------------

def acadus_cmd() -> list[str]:
    exe = Path(sys.executable).parent / "acadus-kb"
    return [str(exe)] if exe.exists() else [sys.executable, "-m", "acadus_kb"]


class ServerProcess:
    """`acadus-kb serve server` on a port, its output appended to one log file."""

    def __init__(self, config: Path, port: int, env: dict, log: Path):
        self.config, self.port, self.env, self.log = config, port, env, log
        self.proc: subprocess.Popen | None = None

    @property
    def base(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def start(self, timeout: float = 60) -> "ServerProcess":
        out = open(self.log, "a", encoding="utf-8")
        self.proc = subprocess.Popen([*acadus_cmd(), "serve", "server", "--config", str(self.config), "--port", str(self.port)],
                                     stdout=out, stderr=subprocess.STDOUT, env=self.env, stdin=subprocess.DEVNULL)
        out.close()
        end = time.time() + timeout
        while time.time() < end:
            if self.proc.poll() is not None:
                raise AssertionError(f"the server exited with {self.proc.returncode}:\n{self.log.read_text()[-4000:]}")
            try:
                if requests.get(self.base + "/healthz", timeout=2).status_code == 200:
                    return self
            except requests.ConnectionError:
                pass
            time.sleep(0.1)
        raise AssertionError("the server did not answer /healthz")

    def stop(self, sig=signal.SIGTERM, timeout: float = 30) -> int | None:
        if self.proc is None or self.proc.poll() is not None:
            return self.proc.returncode if self.proc else None
        self.proc.send_signal(sig)
        try:
            return self.proc.wait(timeout)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            return self.proc.wait(10)


def server_toml(data_dir: Path, db_url: str, port: int, issuer: str, endpoint: str, import_dir: Path) -> str:
    q = json.dumps
    return f"""\
[server]
data_dir = {q(str(data_dir))}
database_url = {q(db_url)}
public_base_url = "http://127.0.0.1:{port}"
admins = [{q(EMAIL['root'])}]
allowed_domains = [{q(DOMAIN)}]
import_dirs = [{q(str(import_dir))}]

[auth]
mode = "oidc"
login_rate_per_minute = 1000

[auth.oidc]
issuer = {q(issuer)}
client_id = "acadus-org"
domain_claim = "hd"

[jobs]
max_concurrent = 4

[provider]
kind = "openai-compatible"
base_url = {q(endpoint)}

[export]
allow_local = true
allowed_remote_prefixes = ["file:///"]
"""


def server_env(tmp: Path) -> dict:
    env = {k: os.environ[k] for k in ("PATH", "HOME", "LANG", "TZ", "SYSTEMROOT") if k in os.environ}
    env.update({"ACADUS_SESSION_SECRET": SESSION_SECRET, "ACADUS_OIDC_CLIENT_SECRET": OIDC_SECRET,
                "ACADUS_MODEL_KEY": SERVER_MODEL_KEY, "PYTHONUNBUFFERED": "1",
                "GIT_AUTHOR_NAME": "acadus server", "GIT_AUTHOR_EMAIL": "server@jb.example",
                "GIT_COMMITTER_NAME": "acadus server", "GIT_COMMITTER_EMAIL": "server@jb.example"})
    return env


# People and their clients ---------------------------------------------------------------------

class Browser(requests.Session):
    """A signed-in browser: the session cookie plus the CSRF header every
    state-changing request from a browser needs."""

    def __init__(self, base: str):
        super().__init__()
        self.base = base

    def request(self, method, url, *a, **kw):
        if url.startswith("/"):
            url = self.base + url
        kw.setdefault("timeout", 60)
        return super().request(method, url, *a, **kw)


def sign_in(issuer: FakeIssuer, base: str, email: str, hd: str | None = None) -> tuple[Browser, requests.Response]:
    """The whole OIDC round trip a browser makes: /auth/login, the issuer's
    authorize endpoint, the callback, and the redirect to `next`."""
    issuer.email = email
    issuer.claims = {"hd": hd or email.split("@")[1], "name": email.split("@")[0].title()}
    b = Browser(base)
    r = b.get("/auth/login", params={"next": "/"}, allow_redirects=True)
    if r.ok:
        me = b.get("/api/me")
        if me.ok:
            b.headers["X-CSRF-Token"] = me.json()["csrf_token"]
    return b, r


def pat_client(base: str, token: str) -> Browser:
    c = Browser(base)
    c.headers["Authorization"] = f"Bearer {token}"
    return c


def wait_job(client: Browser, slug: str, job_id: int, timeout: float = 120) -> dict:
    end = time.time() + timeout
    while time.time() < end:
        job = client.get(f"/kb/{slug}/api/jobs/{job_id}").json()
        if job["status"] not in ACTIVE:
            return job
        time.sleep(0.2)
    raise AssertionError(f"job {job_id} on {slug} did not finish")


def run_job(client: Browser, slug: str, kind: str, args: dict | None = None, ok: bool = True, timeout: float = 120) -> dict:
    r = client.post(f"/kb/{slug}/api/jobs", json={"kind": kind, **({"args": args} if args else {})})
    assert r.status_code == 202, r.text
    job = wait_job(client, slug, r.json()["id"], timeout)
    if ok:
        assert job["status"] == "success", (job, client.get(f"/kb/{slug}/api/jobs/{job['id']}/log").text[-3000:])
    return job


def upload(client: Browser, slug: str, pdf: Path) -> str:
    with open(pdf, "rb") as f:
        r = client.post(f"/kb/{slug}/api/inbox", files={"file": (pdf.name, f, "application/pdf")})
    assert r.status_code == 200, r.text
    return r.json()["path"]


# MCP over HTTP ----------------------------------------------------------------------------------

MCP_HEADERS = {"Accept": "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18"}


def mcp(client: Browser, slug: str, method: str, params: dict | None = None) -> requests.Response:
    url = f"/kb/{slug}/mcp"
    init = {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "org-scenario", "version": "1"}}
    r = client.post(url, json={"jsonrpc": "2.0", "id": 0, "method": "initialize", "params": init}, headers=MCP_HEADERS)
    if r.status_code != 200:
        return r
    return client.post(url, json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}, headers=MCP_HEADERS)


def _rpc(r: requests.Response) -> dict:
    assert r.status_code == 200, r.text
    text = r.text
    if r.headers.get("content-type", "").startswith("text/event-stream"):
        text = next(line[5:] for line in text.splitlines() if line.startswith("data:"))
    data = json.loads(text)
    assert "error" not in data, data
    return data["result"]


def mcp_tools(client: Browser, slug: str) -> set[str]:
    return {t["name"] for t in _rpc(mcp(client, slug, "tools/list"))["tools"]}


def mcp_tool(client: Browser, slug: str, name: str, args: dict) -> dict:
    res = _rpc(mcp(client, slug, "tools/call", {"name": name, "arguments": args}))
    assert not res.get("isError"), res
    return json.loads(res["content"][0]["text"])


# Leak audit helpers -----------------------------------------------------------------------------

def files_text(root: Path, skip: tuple[str, ...] = ()) -> dict[str, str]:
    """Every file under a folder, decoded leniently, by relative path."""
    out = {}
    for p in sorted(root.rglob("*")):
        rel = p.relative_to(root).as_posix()
        if p.is_file() and not any(rel.startswith(s) for s in skip):
            out[rel] = p.read_bytes().decode("utf-8", "replace")
    return out


def git_history(root: Path) -> str:
    """Every commit of every ref with its full patch, and every object still
    in the repository (so a blob no ref reaches is searched too)."""
    log = subprocess.run(["git", "-C", str(root), "log", "-p", "--all", "--binary", "--no-color"],
                         capture_output=True, text=True, errors="replace").stdout
    objs = subprocess.run(["git", "-C", str(root), "cat-file", "--batch-all-objects", "--batch"],
                          capture_output=True).stdout.decode("utf-8", "replace")
    return log + "\n" + objs
