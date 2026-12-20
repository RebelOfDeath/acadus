"""The process a server job runs in: `python -m acadus_kb.server.jobrun ARGV...`.

It is the ordinary `acadus-kb` CLI with one difference: every KB it opens is
the hosted KB, with its personal state in the control-plane database. A
pipeline step that touches personal state (a merge folding two papers'
reading blocks, a renamed paper, a reading status from a .bib file) then
updates the database rows, not a stray `overlay/personal.sqlite` in the
hosted folder. The worker passes the KB and the database through
ACADUS_SERVER_KB_ID, ACADUS_SERVER_KB_ROOT, and ACADUS_SERVER_DB_URL.

ACADUS_SERVER_ACTOR names the person who started the job: cards the job pays
for are published to the server's paper cache, and credited in the ledger, as
theirs (ACADUS_SERVER_KB_SLUG and ACADUS_SERVER_CACHE_MAX complete that).

ACADUS_SERVER_PROVIDER carries the `[provider]` table of server.toml as
dotted config keys (kind, endpoint, key variable, models); they replace the
hosted KB's own, so its acadus-kb.toml cannot point the server's key at
another endpoint or read it under another name.

ACADUS_SERVER_UPSTREAMS, set for a `copy`, maps upstream names to the hosted
KBs the server already checked the person may read; `kb.upstream_resolver`
opens those and no other."""
from __future__ import annotations

import os
import sys
from pathlib import Path


def main(argv: list[str]) -> int:
    from ..cli import main as cli_main
    from ..kb import KB
    from .db import DB
    from .overlay import DbOverlayBackend

    # argparse takes the last `--kb`, so one anywhere in the job's own arguments would move the job to another KB.
    # `build_argv` refuses them; this refuses them again, whatever started the process.
    from .jobs import is_kb_flag
    if any(is_kb_flag(a) for a in argv):
        print('{"status": "failure", "reason": "a job may not choose the knowledge base"}')
        return 2
    import json
    kb_id = int(os.environ["ACADUS_SERVER_KB_ID"])
    root = Path(os.environ["ACADUS_SERVER_KB_ROOT"]).resolve()
    db = DB(os.environ.pop("ACADUS_SERVER_DB_URL"))
    forced = json.loads(os.environ.pop("ACADUS_SERVER_PROVIDER", "") or "{}")
    allowed = json.loads(os.environ.pop("ACADUS_SERVER_UPSTREAMS", "") or "{}")

    def resolver(up):
        ref = allowed.get(up.name)
        if not ref:
            return None
        kb = KB(Path(ref["root"]))
        kb.personal_backend = DbOverlayBackend(db, int(ref["kb_id"]))
        return kb

    def backend(kb):
        if kb.root != root:
            return None
        for key, value in forced.items():
            kb.config.set(key, value)
        kb.upstream_resolver = resolver
        from .hosting import attach_cache
        actor = os.environ.get("ACADUS_SERVER_ACTOR") or None
        attach_cache(kb, db, {"id": kb_id, "slug": os.environ.get("ACADUS_SERVER_KB_SLUG") or root.name}, actor,
                     int(os.environ.get("ACADUS_SERVER_CACHE_MAX") or 0) or None)
        return DbOverlayBackend(db, kb_id)

    KB.backend_factory = staticmethod(backend)
    return cli_main(["--kb", str(root), *argv])


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
