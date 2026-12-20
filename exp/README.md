# acadus-exp

acadus-exp is the experiment runner of Acadus. It runs a project's producers
(the scripts and commands that write its figures and values) locally or on
remote machines over SSH, with or without Slurm, in a bare interpreter, a
virtual environment, or a container. It records every run as provenance: the
commit, the environment, the parameters, and a hash of each log and output.

The records follow the `acadus-run/2` format, which the Acadus plugins for
PyCharm and VS Code and [acadus-kb](https://pypi.org/project/acadus-kb/) read.
acadus-exp is part of [Acadus](https://github.com/RebelOfDeath/acadus).

## Install

acadus-exp needs Python 3.12 or later.

```sh
uv tool install acadus-exp
# or: pip install acadus-exp
acadus-exp --version
```

Optional extras: `acadus-exp[mcp]` for the MCP server, `acadus-exp[mlflow]` to
mirror runs to MLflow.

## Quick start

```sh
cd my-project                # a folder with an .acadus/ folder
acadus-exp doctor            # checks the machine and the project
acadus-exp run my-producer   # declared in .acadus/manifest.yaml
acadus-exp status
acadus-exp runs
```

A producer is declared in `.acadus/manifest.yaml`. A script can also declare its
artifacts itself with `acadus_exp.artifact` (`run_context`, `figure`, `value`).

## Documentation

The manifest, remote hosts, experiments, the run format, and the MCP server are
documented at <https://acadus.io/docs/>.

## License

Apache-2.0.
