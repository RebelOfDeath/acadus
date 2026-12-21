"""The run kinds `r`, `julia`, `matlab`, `octave`, `stata`, and `build` and `toolchain` on `command`: parsing and command lines."""
import textwrap

import pytest

from acadus_exp.manifest import parse_manifest_text, resolve_params
from acadus_exp.runners import CommandRunner, JuliaRunner, MatlabRunner, OctaveRunner, RRunner, StataRunner


def parse(body):
    return parse_manifest_text("version: 2\nproducers:\n" + textwrap.indent(textwrap.dedent(body).strip(), "  "))


def one(body):
    m = parse(body)
    assert m.problems == [], [p.message for p in m.problems]
    return m.producers[0]


def problems(body):
    m = parse(body)
    assert not m.producers, "the producer should have been refused"
    return [p.message for p in m.problems]


KINDS = {"r": RRunner, "julia": JuliaRunner, "matlab": MatlabRunner, "octave": OctaveRunner, "stata": StataRunner}


@pytest.mark.parametrize("kind", KINDS)
def test_a_language_producer_has_a_script_like_a_python_producer(kind):
    p = one(f"- {{id: p, run: {{kind: {kind}, script: analysis/main.x}}}}")
    assert p.run.kind == kind and p.script == "analysis/main.x" and p.args == ()
    assert p.run.options["script"] == "analysis/main.x"


@pytest.mark.parametrize("kind", [k for k in KINDS if k != "matlab"])
def test_args_and_interpreter_are_kept(kind):
    p = one(f"- {{id: p, run: {{kind: {kind}, script: s.x, interpreter: /opt/bin/tool, args: [a, --b]}}}}")
    assert p.args == ("a", "--b") and p.run.options["interpreter"] == "/opt/bin/tool"


@pytest.mark.parametrize("kind", KINDS)
def test_a_missing_script_is_a_problem(kind):
    assert any("missing 'script'" in m for m in problems(f"- {{id: p, run: {{kind: {kind}}}}}"))


@pytest.mark.parametrize("kind", KINDS)
def test_an_unknown_field_is_a_problem_with_a_hint(kind):
    (msg,) = problems(f"- {{id: p, run: {{kind: {kind}, script: s.x, interpretr: x}}}}")
    assert f"unknown field 'interpretr' for kind '{kind}'" in msg and "did you mean 'interpreter'" in msg


def test_the_interpreter_must_be_a_string():
    assert any("'interpreter' in 'run'" in m for m in problems("- {id: p, run: {kind: r, script: s.R, interpreter: [Rscript]}}"))


def test_matlab_and_stata_take_parameters_through_the_environment_only():
    for kind in ("matlab", "stata"):
        p = one(f"- {{id: p, run: {{kind: {kind}, script: s.x}}, params: {{n: 3}}}}")
        assert p.params_style == "env"
        assert one(f"- {{id: p, run: {{kind: {kind}, script: s.x}}, params_style: env}}").params_style == "env"
        for style in ("args", "both"):
            (msg,) = problems(f"- {{id: p, run: {{kind: {kind}, script: s.x}}, params_style: {style}}}")
            assert f"kind '{kind}' passes parameters through the environment only" in msg


def test_the_other_languages_default_to_both_and_accept_any_style():
    for kind in ("r", "julia", "octave"):
        assert one(f"- {{id: p, run: {{kind: {kind}, script: s.x}}}}").params_style == "both"
        assert one(f"- {{id: p, run: {{kind: {kind}, script: s.x}}, params_style: args}}").params_style == "args"


def test_matlab_has_no_arguments():
    (msg,) = problems("- {id: p, run: {kind: matlab, script: s.m, args: [x]}}")
    assert "cannot pass 'args'" in msg
    assert one("- {id: p, run: {kind: matlab, script: s.m, args: []}}").args == ()


def test_only_stata_records_a_version():
    assert one("- {id: p, run: {kind: stata, script: s.do, interpreter_version: '18.0'}}").run.options["interpreter_version"] == "18.0"
    assert any("unknown field 'interpreter_version' for kind 'r'" in m for m in problems("- {id: p, run: {kind: r, script: s.R, interpreter_version: '4'}}"))


def test_the_run_block_round_trips_to_a_dict():
    p = one("- {id: p, run: {kind: stata, script: s.do, args: [a], interpreter_version: '18'}}")
    assert p.run.to_dict() == {"kind": "stata", "script": "s.do", "args": ["a"], "interpreter_version": "18"}


# command: build and toolchain


def test_command_accepts_build_as_a_list_or_a_shell_string_and_a_toolchain():
    p = one("""
        - id: sim
          run:
            kind: command
            build: [cargo, build, --release]
            argv: [target/release/simulate]
            toolchain: [[cargo, --version], [rustc, --version]]
    """)
    assert p.run.options["build"] == ("cargo", "build", "--release")
    assert p.run.options["toolchain"] == (("cargo", "--version"), ("rustc", "--version"))
    assert p.run.to_dict()["toolchain"] == [["cargo", "--version"], ["rustc", "--version"]]
    q = one("- {id: sim, run: {kind: command, build: 'make -j4', shell: ./sim}}")
    assert q.run.options["build"] == "make -j4"


@pytest.mark.parametrize("field, value, text", [
    ("build", "''", "must not be blank"),
    ("build", "[]", "must not be empty"),
    ("build", "[1, 2]", "must be a list of strings"),
    ("build", "3", "must be a list of strings or a shell string"),
    ("toolchain", "[cargo, --version]", "must be a list of argv lists"),
    ("toolchain", "[[]]", "must not be empty"),
    ("toolchain", "[[cargo, 1]]", "must be a list of strings"),
    ("toolchain", "cargo", "must be a list of argv lists"),
])
def test_bad_build_and_toolchain_are_problems(field, value, text):
    ms = problems(f"- {{id: sim, run: {{kind: command, argv: [./sim], {field}: {value}}}}}")
    assert any(text in m for m in ms), ms


def test_build_and_toolchain_belong_to_command_only():
    assert any("unknown field 'build' for kind 'python'" in m for m in problems("- {id: p, run: {kind: python, script: s.py, build: [make]}}"))
    assert any("unknown field 'toolchain' for kind 'r'" in m for m in problems("- {id: p, run: {kind: r, script: s.R, toolchain: [[R, --version]]}}"))


def test_a_command_without_the_new_fields_is_as_before():
    p = one("- {id: sim, run: {kind: command, argv: [./sim]}}")
    assert p.run.to_dict() == {"kind": "command", "argv": ["./sim"]}


# command lines


def command(kind, extra="", params=None, **run):
    p = one(f"- {{id: p, run: {{kind: {kind}, script: analysis/main.x{extra}}}{params or ''}}}")
    return KINDS[kind]().command(p, resolve_params(p).values)


def test_r_command_line():
    cmd = command("r", ", args: [--fast]", ", params: {n: 3}")
    assert cmd.argv == ("Rscript", "analysis/main.x", "--fast", "--n", "3") and cmd.env == {"ACADUS_PARAM_N": "3"} and cmd.inputs == ("analysis/main.x",)
    assert command("r", ", interpreter: /usr/local/bin/Rscript").argv[0] == "/usr/local/bin/Rscript"


def test_r_params_style_args_leaves_the_environment_alone():
    p = one("- {id: p, run: {kind: r, script: s.R}, params: {n: 3}, params_style: args}")
    cmd = RRunner().command(p, resolve_params(p).values)
    assert cmd.argv == ("Rscript", "s.R", "--n", "3") and cmd.env == {}


def test_julia_command_line_names_the_project_root():
    assert command("julia", ", args: [x]").argv == ("julia", "--project=.", "analysis/main.x", "x")
    p = one("- {id: p, run: {kind: julia, script: main.jl}, cwd: sub/dir}")
    assert JuliaRunner().command(p, {}).argv == ("julia", "--project=../..", "main.jl")
    p = one("- {id: p, run: {kind: julia, script: main.jl, interpreter: /opt/julia/bin/julia}, cwd: analysis}")
    cmd = JuliaRunner().command(p, {})
    assert cmd.argv == ("/opt/julia/bin/julia", "--project=..", "main.jl") and cmd.cwd == "analysis"


def test_octave_command_line():
    assert command("octave", ", args: [a]").argv == ("octave", "--no-gui", "--quiet", "analysis/main.x", "a")


def test_matlab_command_line_and_environment_parameters():
    cmd = command("matlab", "", ", params: {n: 3, name: {default: x, type: str}}")
    assert cmd.argv == ("matlab", "-batch", "run('analysis/main.x')")
    assert cmd.env == {"ACADUS_PARAM_N": "3", "ACADUS_PARAM_NAME": "x"}
    p = one("- {id: p, run: {kind: matlab, script: \"it's/main.m\"}}")
    assert MatlabRunner().command(p, {}).argv[2] == "run('it''s/main.m')"


def test_stata_command_line_and_environment_parameters():
    cmd = command("stata", ", args: [a, b]", ", params: {n: 3}")
    assert cmd.argv == ("stata-mp", "-b", "do", "analysis/main.x", "a", "b") and cmd.env == {"ACADUS_PARAM_N": "3"}
    assert command("stata", ", interpreter: stata-se").argv[0] == "stata-se"


def test_command_runner_ignores_build_and_toolchain():
    p = one("- {id: p, run: {kind: command, build: [make], argv: [./sim, --x], toolchain: [[make, --version]]}}")
    assert CommandRunner().command(p, {}).argv == ("./sim", "--x")
