"""The process a server job runs in: `python -m acadus_kb.server.jobrun ARGV...`.

It is the ordinary `acadus-kb` CLI with one difference: every KB it opens is
the hosted KB, with its personal state in the control-plane database. A
pipeline step that touches personal state (a merge folding two papers'
reading blocks, a renamed paper, a reading status from a .bib file) then
updates the database rows, not a stray `overlay/personal.sqlite` in the
hosted folder. The worker passes the KB and the database through
ACADUS_SERVER_KB_ID, ACADUS_SERVER_KB_ROOT, and ACADUS_SERVER_DB_URL."""
from __future__ import annotations

import os
import sys
from pathlib import Path


def main(argv: list[str]) -> int:
    from ..cli import main as cli_main
    from ..kb import KB
    from .db import DB
    from .overlay import DbOverlayBackend

    kb_id = int(os.environ["ACADUS_SERVER_KB_ID"])
    root = Path(os.environ["ACADUS_SERVER_KB_ROOT"]).resolve()
    db = DB(os.environ.pop("ACADUS_SERVER_DB_URL"))

    def backend(kb):
        return DbOverlayBackend(db, kb_id) if kb.root == root else None

    KB.backend_factory = staticmethod(backend)
    return cli_main(["--kb", str(root), *argv])


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
