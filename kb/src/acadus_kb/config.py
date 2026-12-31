"""acadus-kb.toml. Every key has a default here, so a config
file only needs the keys a user wants to change."""
from __future__ import annotations

import copy
import tomllib
from pathlib import Path

CONFIG_NAME = "acadus-kb.toml"

DEFAULTS: dict = {
    "kb": {"name": "My field", "shard_papers_by_year": False, "kind": "personal"},
    "provider": {
        "kind": "claude-cli",
        "claude_bin": "claude",
        "codex_bin": "codex",
        "codex_home": "",
        "model_card": "claude-sonnet-5-5",
        "model_light": "claude-sonnet-5-5",
        "model_synth": "claude-sonnet-5-5",
        "model_ask": "claude-opus-5-5",
        # `effort_card` and `effort_synth` are absent on purpose: a config
        # that only sets the older `effort` key keeps that meaning, and
        # llm.stage_effort falls back to STAGE_EFFORT_DEFAULTS when neither is set.
        "effort_light": "low",
        "effort_ask": "high",
        "concurrency": 4,
        "retries": 3,
        "max_budget_usd_per_call": 0.50,
        "isolation": "auto",
        "timeout_s": 600,
    },
    "card": {
        "max_input_tokens": 60000,
        "evidence_ratio": 0.90,
        "max_rejected_fraction": 0.40,
        # What happens to a card when the paper's text changes: verify (keep it when its quotes survive,
        # else re-card), ask (file a reuse-card proposal), recard (always re-card).
        "on_text_change": "verify",
        "expected_output_tokens": 3000,
    },
    # The paper cache (docs/agents/kb/paper-cache.md). `backend = "none"` is today's behaviour.
    "cache": {"backend": "none", "path": "", "url": "", "token_env": "", "publish": True, "near_hit": "ask", "near_hit_jaccard": 0.80},
    "index": {"fulltext": True, "chunk_chars": 2000},
    # Subscriptions (docs/agents/kb/federation.md). `[[upstreams]]` entries are tables with name, url or path, and token_env.
    "upstreams": [],
    "federation": {"upstreams_max_mb": 500},
    # Vocabulary mappings to upstreams (docs/agents/kb/vocabulary.md). `auto` runs `mappings suggest` after a pull that fetched something.
    "mappings": {"auto": True, "auto_budget_usd": 0.25, "min_confidence": 0.5, "candidates": 8, "batch": 30,
                 "prefix": "", "license": "https://w3id.org/sssom/license/unspecified"},
    "promotion": {"min_papers": 2, "complete": True, "challenge_stances": ["raises", "evidences", "reframes"]},
    "resolve": {"fuzzy_accept": 0.92, "fuzzy_cutoff": 0.85, "adjudicate": True, "adjudicate_neighbors": 10},
    "hygiene": {
        "split_above": 150,
        "pending_ttl_days": 180,
        "fuzzy_review": 0.80,
        "cooccurrence_review": 0.60,
        "cooccurrence_min_shared": 5,
    },
    "synthesis": {"concept_threshold_step": 5, "auto": True},
    "delta": {"auto": True, "min_existing": 3, "neighbours": 8},
    "queue": {
        "w_cited_by_read": 3.0,
        "w_typed_mention_by_read": 2.0,
        "w_focus_overlap": 1.5,
        "w_recency": 1.0,
        "recency_years": 5,
        "include_external": True,
    },
    "focus": {"concepts": []},
    "sources": {
        "email": "",
        "bibtex": {"reading_status_field": "readstatus", "default_status": "unread"},
        "zotero": {
            "enabled": False,
            "library": "user",
            "mode": "local",
            "data_dir": "~/Zotero",
            "api_key_env": "ZOTERO_API_KEY",
            "user_id": "",
            "collections": [],
        },
        "semantic_scholar": {"api_key_env": "SEMANTIC_SCHOLAR_API_KEY"},
        "openalex": {"api_key_env": "OPENALEX_API_KEY"},
    },
    "acquire": {
        "unpaywall": True,
        "publisher_proxy": "",
        "publisher_headers": {},
        "timeout_s": 60,
    },
    "network": {"offline": False, "user_agent": "acadus-kb/1.0 (+https://github.com/RebelOfDeath/acadus)"},
    "team": {"mode": "solo", "auto_commit": True, "remote": "origin", "base_branch": "main"},
    "validate": {"max_attempts": 5},
    # Ask. `ask_engine`: auto (the CLI of a claude-cli or codex-cli provider, else the harness) | claude-cli | codex-cli | harness.
    "web": {"ask_engine": "auto", "ask_max_turns": 16, "ask_budget_usd": 1.0, "ask_timeout_s": 600},
    # USD per million tokens. Users add any model under [pricing].
    "pricing": {
        "claude-sonnet-5-5": {"input": 2.0, "output": 10.0},
        "claude-opus-5-5": {"input": 4.0, "output": 20.0},
        "claude-haiku-5-5": {"input": 0.10, "output": 0.50},
        "claude-sonnet-5": {"input": 2.0, "output": 10.0},
        "claude-opus-5": {"input": 5.0, "output": 25.0},
        "claude-haiku-4-5-20251001": {"input": 1.0, "output": 5.0},
    },
}


# The models a `codex-cli` knowledge base uses when its file names none: Codex
# with a ChatGPT login cannot run the Claude models above.
CODEX_MODELS = {
    "model_card": "gpt-6-sol",
    "model_light": "gpt-6-luna",
    "model_synth": "gpt-6-sol",
    "model_ask": "gpt-6-astra",
}


def _merge(base: dict, over: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out


class Config:
    # The environment a CLI provider's subprocess gets, set by the org server (`server/config.cli_env`). It holds a
    # login, so it is an attribute and never a key of `data`. None: the environment of this process.
    cli_env: dict | None = None

    def __init__(self, data: dict):
        self.data = _merge(DEFAULTS, data)
        given = data.get("provider") if isinstance(data.get("provider"), dict) else {}
        if given.get("kind") == "codex-cli":
            for key, model in CODEX_MODELS.items():
                if key not in given:
                    self.data["provider"][key] = model

    @classmethod
    def load(cls, path: Path) -> "Config":
        if not path.exists():
            return cls({})
        with path.open("rb") as f:
            return cls(tomllib.load(f))

    def get(self, dotted: str, default=None):
        node = self.data
        for part in dotted.split("."):
            if not isinstance(node, dict) or part not in node:
                return default
            node = node[part]
        return node

    def __getitem__(self, section: str) -> dict:
        return self.data[section]

    def set(self, dotted: str, value) -> None:
        node = self.data
        parts = dotted.split(".")
        for part in parts[:-1]:
            node = node.setdefault(part, {})
        node[parts[-1]] = value


TEMPLATE = """\
# acadus-kb configuration. Every key has a default; see the README for all of them.

[kb]
name = "{name}"
shard_papers_by_year = false
kind = "personal"                  # personal | shared: where reading state and notes live

[provider]
kind = "claude-cli"                # claude-cli | codex-cli | anthropic-sdk | openai-compatible
claude_bin = "claude"
model_card = "claude-sonnet-5-5"
model_light = "claude-sonnet-5-5"  # claim pairing, alias adjudication, hygiene
model_synth = "claude-sonnet-5-5"  # concept and challenge synthesis, deltas, briefs
model_ask = "claude-opus-5-5"      # Ask
effort_card = "high"               # low | medium | high | xhigh | max
effort_light = "low"
effort_synth = "medium"
effort_ask = "high"
concurrency = 4
retries = 3
max_budget_usd_per_call = 0.50
isolation = "auto"                 # auto | bare | safe-mode

[index]
fulltext = true

# [cache]                          # share cards between knowledge bases; see docs/agents/kb/paper-cache.md
# backend = "folder"               # none | folder | server
# path = "~/.cache/acadus-kb/papers"   # folder backend
# url = "https://kb.example.org"       # server backend; the token comes from the variable token_env names
# token_env = "ACADUS_TOKEN"
# near_hit = "ask"                 # ask | verify | off

# [[upstreams]]                    # shared knowledge bases to read next to this one; see docs/agents/kb/federation.md
# name = "hall"
# url = "https://kb.example.org/kb/hall"
# token_env = "ACADUS_HALL_TOKEN"   # the name of an environment variable; the token itself never goes in this file

# [mappings]                       # vocabulary mappings to upstreams; see docs/agents/kb/vocabulary.md
# auto = true                      # run `acadus-kb mappings suggest` after a pull that fetched something
# auto_budget_usd = 0.25           # the most that run may spend

[promotion]
min_papers = 2
complete = true                    # draft missing definitions and parents for candidates at the threshold

[resolve]
fuzzy_accept = 0.92
adjudicate = true

[hygiene]
split_above = 150
pending_ttl_days = 180
fuzzy_review = 0.80
cooccurrence_review = 0.60

[synthesis]
concept_threshold_step = 5

[focus]
concepts = []

[sources]
email = ""                         # sent to Crossref, OpenAlex, and Unpaywall as the polite-pool contact

[sources.zotero]
enabled = false
library = "user"                   # user | group:<id>
mode = "local"                     # local | api

[team]
mode = "solo"                      # solo (commit to main) | pr (branch and open a PR)
"""
