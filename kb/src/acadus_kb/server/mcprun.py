"""The MCP server `claude -p` starts for an Ask on the org server: `python -m acadus_kb.server.mcprun`.

`acadus-kb serve mcp` would open the hosted folder as a local KB, with an empty personal state, every tool, and
upstreams it may not read. This opens it as the server does: personal state in the control-plane database, bound
to the asker; the tools their role allows, of those Ask offers; and the upstreams the server already checked they
may read. The server passes all of it as JSON in ACADUS_SERVER_ASK, in the MCP configuration file of that one run
(the CLI itself never gets it in its environment)."""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

ENV = "ACADUS_SERVER_ASK"


def launcher(cfg, kb, kb_row: dict):
    """`kb.mcp_launcher` of a hosted KB (see `ask.ask_args`)."""
    def launch(user, role, layers, tools) -> dict:
        from .. import upstreams
        allowed = {}
        for up in upstreams.upstream_list(kb):
            source = kb.upstream_resolver(up) if kb.upstream_resolver else None
            if source is not None:
                allowed[up.name] = {"root": str(source.root), "kb_id": source.personal_backend.kb_id}
        spec = {"db_url": cfg.job_db_url(), "kb_id": kb_row["id"], "root": str(kb.root), "user": user, "role": role,
                "layers": list(layers), "tools": list(tools), "upstreams": allowed}
        return {"command": sys.executable, "args": ["-m", "acadus_kb.server.mcprun"], "env": {ENV: json.dumps(spec)}}
    return launch


def build(spec: dict):
    from ..kb import KB
    from ..mcp_server import build_server
    from .db import DB
    from .overlay import DbOverlayBackend
    db, user = DB(spec["db_url"]), spec["user"]

    def resolver(up):
        ref = spec["upstreams"].get(up.name)
        if not ref:
            return None
        source = KB(Path(ref["root"]))
        source.personal_backend = DbOverlayBackend(db, int(ref["kb_id"]), bound_user=user)
        return source

    kb = KB(Path(spec["root"]))
    kb.personal_backend = DbOverlayBackend(db, int(spec["kb_id"]), bound_user=user)
    kb.upstream_resolver = resolver
    kb.config.set("server.forced", True)
    return build_server(kb, user=user, role=spec["role"], tools=spec["tools"], layers=tuple(spec["layers"]), source="ask",
                        explain_errors=True)


def main() -> int:
    build(json.loads(os.environ.pop(ENV))).run("stdio")
    return 0


if __name__ == "__main__":
    sys.exit(main())
