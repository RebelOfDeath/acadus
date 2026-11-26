// The test cases. Each case is materialised as a directory under cases/ with the files the Java oracle and the
// TypeScript adapters read: reference.conf, user.conf, project.conf, typed.txt, and any file an include needs.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const REF = readFileSync(join(here, '..', 'fixtures', 'reference.conf'), 'utf8');

/** A tiny reference used by the edge cases so that cross-layer behaviour is visible. */
const SMALL_REF = `acadus {
  ai {
    provider = "http"
    http { model = "openai/gpt-4o-mini", temperature = 0.2, max-tokens = 400 }
    claude-cli { executable-path = "claude" }
  }
  list = [1, 2]
}
`;

/** @type {{name: string, group: string, files: Record<string,string>, typed?: string, note?: string}[]} */
export const cases = [];
const add = (group, name, files, extra = {}) => cases.push({ group, name, files, ...extra });

// ---- Acadus's own files and tests ---------------------------------------------------------------------------
add('acadus', 'reference-conf-alone', { 'reference.conf': REF }, {
  typed: 'string acadus.ai.provider\nstring acadus.ai.context\nstring acadus.ai.http.base-url\nstring acadus.ai.http.model\ndouble acadus.ai.http.temperature\nint acadus.ai.http.max-tokens\nint acadus.ai.http.request-timeout-seconds\nstring acadus.ai.claude-cli.executable-path\nint acadus.ai.claude-cli.request-timeout-seconds\nstring acadus.knowledge-base.path\nhas acadus.agents.default-engine\n',
  note: 'the shipped reference.conf, copied unchanged'
});
add('acadus', 'layering-test-3-user-file-wins', {
  'reference.conf': REF,
  'user.conf': 'acadus.ai.http.base-url = "https://api.openai.com/v1"\nacadus.ai.claude-cli.executable-path = "/usr/local/bin/claude"',
}, { typed: 'string acadus.ai.http.base-url\nstring acadus.ai.claude-cli.executable-path\nstring acadus.ai.http.model\n', note: 'AcadusConfigLayeringTest.testExplicitConfFileWinsOverSettings' });
add('acadus', 'layering-project-over-user', {
  'reference.conf': REF,
  'user.conf': 'acadus.ai.provider = "http"\nacadus.ai.http.model = "user-model"\nacadus.ai.http.temperature = 0.9',
  'project.conf': 'acadus {\n  ai {\n    provider = "claude-cli"   # project wins\n    context = "paragraph"\n    claude-cli { model = "claude-sonnet-5", request-timeout-seconds = 120 }\n  }\n}\n',
});
add('acadus', 'api-key-in-project-file-is-dropped', {
  'reference.conf': REF,
  'user.conf': 'acadus.ai.http.api-key = "user-key"',
  'project.conf': 'acadus {\n  ai {\n    provider = "http"\n    http {\n      api-key = "sk-leaked"\n      model = "m"\n    }\n  }\n}',
}, { note: 'AcadusConfig.buildConfig: withoutPath("acadus.ai.http.api-key") on the project layer; the user layer key must survive' });
add('acadus', 'api-key-dotted-in-project-file', {
  'reference.conf': REF,
  'project.conf': 'acadus.ai.http.api-key = "sk-leaked"\nacadus.ai.http.model = "m"',
});
add('acadus', 'agents-roles-from-docs', {
  'reference.conf': REF,
  'project.conf': 'acadus.agents {\n  default-engine = "claude-cli"\n  roles {\n    rewrite { engine = "claude-cli", model = "claude-sonnet-5" }\n    citation-check.engine = "fake"\n    citation-check.model = "file-model"\n  }\n}',
}, { typed: 'string acadus.agents.default-engine\nstring acadus.agents.roles.rewrite.model\nstring acadus.agents.roles.citation-check.engine\n', note: 'AgentRoleConfigFileTest, docs/ai-rewrites.md' });
add('acadus', 'agents-blank-value', { 'reference.conf': REF, 'user.conf': 'acadus.agents.roles.plan.engine = "  "' }, { typed: 'string acadus.agents.roles.plan.engine\n' });
add('acadus', 'docs-project-file', {
  'reference.conf': REF,
  'project.conf': `acadus {
  ai {
    provider = "claude-cli"   # "claude-cli", "http", or "none"
    context = "paragraph"     # "sentence" (default) or "paragraph"
    claude-cli {
      executable-path = "claude"
      model = "claude-sonnet-5"
      request-timeout-seconds = 60
    }
  }
}
`,
}, { note: 'docs/ai-rewrites.md, project file' });
add('acadus', 'docs-user-file-http', {
  'reference.conf': REF,
  'user.conf': `acadus {
  ai {
    provider = "http"
    http {
      base-url = "https://openrouter.ai/api/v1"
      model = "openai/gpt-4o-mini"
      api-key = "sk-or-..."   # the user file only
    }
  }
}
`,
}, { note: 'docs/ai-rewrites.md, user file' });
add('acadus', 'scaffolded-project-conf', {
  'reference.conf': REF,
  'project.conf': `# Acadus project config — commit this file; never put api-key here.
acadus {
  ai {
    # provider = "http"   # uncomment to override the default
    http {
      # base-url = "https://openrouter.ai/api/v1"
      # model = "openai/gpt-4o-mini"
    }
  }
}`,
}, { note: 'the template ProjectScaffolder writes, with an em dash in a comment and no trailing newline' });
add('acadus', 'kb-path-appended-dotted-line-wins', {
  'reference.conf': REF,
  'project.conf': 'acadus {\n  knowledge-base {\n    path = "old"\n  }\n}\nacadus.knowledge-base.path = "new/dir"\n',
}, { typed: 'string acadus.knowledge-base.path\n', note: 'KnowledgeBaseService.withKnowledgeBasePath appends a dotted line; a later key wins' });
add('acadus', 'kb-path-replaced-in-place', {
  'reference.conf': REF,
  'project.conf': '# keep me\nacadus.knowledge-base.path = "a b/c"\nacadus.ai.provider = "none"\n',
}, { typed: 'string acadus.knowledge-base.path\n', note: 'spaces in a path' });
add('acadus', 'kb-path-windows-escaped', { 'reference.conf': REF, 'project.conf': 'acadus.knowledge-base.path = "C:\\\\Users\\\\me\\\\lit"\n' }, { typed: 'string acadus.knowledge-base.path\n' });

// ---- Comments -----------------------------------------------------------------------------------------------
add('comments', 'hash-and-slash-comments', { 'user.conf': '# one\n// two\na = 1 # three\nb = 2 // four\n# c = 3\n' });
add('comments', 'hash-inside-quoted-string', { 'user.conf': 'a = "x # y"\nb = "x // y"\n' });
add('comments', 'unquoted-url-with-slashes', { 'user.conf': 'acadus.ai.http.base-url = https://openrouter.ai/api/v1\n' }, { note: '// starts a comment inside an unquoted string, so the value is "https:"' });
add('comments', 'unquoted-path-with-single-slash', { 'user.conf': 'path = literature/papers\nother = ./a/b\n' });
add('comments', 'comment-only-file', { 'user.conf': '# nothing here\n// at all\n' });
add('comments', 'empty-file', { 'user.conf': '' });
add('comments', 'whitespace-only-file', { 'user.conf': '  \n\t\n' });
add('comments', 'comment-without-final-newline', { 'user.conf': 'a = 1 # end' });

// ---- Scalars and unquoted strings -----------------------------------------------------------------------------
add('scalars', 'unquoted-values', { 'user.conf': 'provider = claude-cli\nmodel = claude-sonnet-5\nflag = true\nflag2 = yes\nnum = 1.5\nint = 42\nneg = -7\nexp = 1e3\nnothing = null\nversion = 1.2.3\nhex = 0x10\ndot = .5\nzero = 007\n' });
add('scalars', 'string-concatenation-with-whitespace', { 'user.conf': 'a = foo bar   baz\nb = "x" "y"\nc = 1 2\nd = true false\n' });
add('scalars', 'quoted-escapes', { 'user.conf': 'a = "tab\\there"\nb = "nl\\nx"\nc = "uni\\u00e9"\nd = "q\\"q"\ne = "back\\\\slash"\nf = "slash\\/ok"\n' });
add('scalars', 'invalid-escape-windows-path', { 'user.conf': 'acadus.ai.claude-cli.executable-path = "C:\\Program Files\\claude.exe"\n' }, { note: 'Typesafe rejects \\P; the layer is then ignored by AcadusConfig' });
add('scalars', 'unicode-values', { 'user.conf': 'name = "Zoë Müller"\nkey-é = 1\nemoji = "🙂"\ncjk = 日本語\n' });
add('scalars', 'crlf-line-endings', { 'user.conf': 'a = 1\r\nb = "x"\r\nc {\r\n  d = 2\r\n}\r\n' });
add('scalars', 'utf8-bom', { 'user.conf': '\uFEFFa = 1\nb = 2\n' });
add('scalars', 'tabs-and-odd-whitespace', { 'user.conf': '\ta\t=\t1\n  b   :   2  \n' });
add('scalars', 'numbers-as-text', { 'user.conf': 'a = 1.0\nb = 1.50\nc = 100000000000000000000\nd = 0.1\ne = -0\nf = 1E2\n' });
add('scalars', 'booleans-and-null-case', { 'user.conf': 'a = true\nb = false\nc = null\nd = True\ne = on\nf = NULL\n' });
add('scalars', 'keys-with-dashes-dots-quotes', { 'user.conf': 'a-b = 1\n"c.d" = 2\n"e f" = 3\ng."h.i".j = 4\n' });
add('scalars', 'key-with-space-unquoted', { 'user.conf': 'a b = 1\n' });
add('scalars', 'numeric-keys', { 'user.conf': '1 = a\n2.5 = b\n' });

// ---- Strings ------------------------------------------------------------------------------------------------
add('strings', 'triple-quoted-multiline', { 'user.conf': 'text = """line one\nline "two"\n  indented"""\nafter = 1\n' });
add('strings', 'triple-quoted-with-trailing-quotes', { 'user.conf': 'a = """ends with quote\\""""\nb = """x"""" y"""\n' });
add('strings', 'triple-quoted-empty', { 'user.conf': 'a = """"""\nb = ""\n' });
add('strings', 'triple-quoted-with-hash-and-slashes', { 'user.conf': 'a = """# not a comment // still not"""\n' });
add('strings', 'triple-quoted-no-escapes', { 'user.conf': 'a = """C:\\Users\\me\\n"""\n' });

// ---- Separators, roots, structure ---------------------------------------------------------------------------------
add('structure', 'colon-and-equals', { 'user.conf': 'a : 1\nb = 2\nc { d : 3 }\ne : { f = 4 }\n' });
add('structure', 'no-separator-before-brace', { 'user.conf': 'a { b { c = 1 } }\n' });
add('structure', 'braces-around-root', { 'user.conf': '{\n  a = 1\n  b { c = 2 }\n}\n' });
add('structure', 'empty-root-braces', { 'user.conf': '{}' });
add('structure', 'plain-json', { 'user.conf': '{"acadus": {"ai": {"provider": "none", "http": {"temperature": 0.5}}}, "list": [1, 2, 3]}' });
add('structure', 'commas-and-newlines', { 'user.conf': 'a = 1, b = 2\nc = 3,\n\nd = 4\n' });
add('structure', 'trailing-commas', { 'user.conf': 'list = [1, 2, 3,]\nobj { a = 1, b = 2, }\n' });
add('structure', 'array-separated-by-newlines', { 'user.conf': 'list = [\n  1\n  2\n  "three"\n]\n' });
add('structure', 'nested-arrays-and-objects', { 'user.conf': 'a = [[1, 2], [3], {x = 1}, []]\nb = [{a = 1}, {b = 2}]\n' });
add('structure', 'array-concatenation', { 'user.conf': 'a = [1, 2] [3]\nb = ${a} [4]\n' });
add('structure', 'object-concatenation', { 'user.conf': 'a = {x = 1} {y = 2}\nb = ${a} {z = 3}\n' });

// ---- Object merging ------------------------------------------------------------------------------------------
add('merge', 'duplicate-objects-merge', { 'user.conf': 'a { b = 1, c = 2 }\na { c = 3, d = 4 }\n' });
add('merge', 'dotted-paths-merge', { 'user.conf': 'a.b.c = 1\na.b.d = 2\na.e = 3\n' });
add('merge', 'scalar-replaces-object-and-back', { 'user.conf': 'a { b = 1 }\na = 5\nc = 5\nc { d = 1 }\n' });
add('merge', 'null-erases-object', { 'user.conf': 'a { b = 1, c = 2 }\na = null\nd { e = 1 }\nd.e = null\n' });
add('merge', 'array-replaces-array', { 'reference.conf': SMALL_REF, 'user.conf': 'acadus.list = [9]\n' });
add('merge', 'layers-merge-deeply', { 'reference.conf': SMALL_REF, 'user.conf': 'acadus.ai.http.model = "u"', 'project.conf': 'acadus.ai.http { temperature = 0.7 }\nacadus.ai.claude-cli.model = "p"' });
add('merge', 'layer-sets-object-where-reference-has-scalar', { 'reference.conf': SMALL_REF, 'user.conf': 'acadus.ai.provider { weird = true }' });
add('merge', 'layer-sets-scalar-where-reference-has-object', { 'reference.conf': SMALL_REF, 'user.conf': 'acadus.ai.http = "off"' });
add('merge', 'later-key-in-same-file-wins', { 'user.conf': 'a = 1\na = 2\nb { c = 1 }\nb.c = 9\n' });
add('merge', 'project-null-hides-user-value', { 'reference.conf': SMALL_REF, 'user.conf': 'acadus.ai.provider = "claude-cli"', 'project.conf': 'acadus.ai.provider = null' });

// ---- Substitutions and environment ------------------------------------------------------------------------------
add('substitution', 'simple-and-forward', { 'user.conf': 'a = ${b}\nb = 5\nc = ${b}${b}\nd = "x"${b}"y"\n' });
add('substitution', 'path-substitution', { 'user.conf': 'a { b { c = 1 } }\nd = ${a.b.c}\ne = ${a.b}\n' });
add('substitution', 'optional-missing', { 'user.conf': 'a = ${?NOPE_ACADUS_SPIKE}\nb = 1\nc = ${?NOPE_ACADUS_SPIKE} "tail"\n' });
add('substitution', 'required-missing-is-an-error', { 'user.conf': 'a = ${NOPE_ACADUS_SPIKE}\n' }, { note: 'resolve() throws; AcadusConfig does not catch it' });
add('substitution', 'environment-variable', { 'user.conf': 'a = ${ACADUS_SPIKE_ENV}\nb = ${?ACADUS_SPIKE_ENV}"-suffix"\nc = ${ACADUS_SPIKE_EMPTY}\n' });
add('substitution', 'config-overrides-environment', { 'user.conf': 'ACADUS_SPIKE_ENV = "from-config"\na = ${ACADUS_SPIKE_ENV}\n' });
add('substitution', 'cross-layer-reference-to-reference-conf', { 'reference.conf': SMALL_REF, 'user.conf': 'acadus.ai.http.model = ${acadus.ai.provider}"/custom"\nmine = ${acadus.ai.http.temperature}\n' }, { note: 'a layer refers to a key that only the fallback defines' });
add('substitution', 'cross-layer-project-refers-to-user', { 'reference.conf': SMALL_REF, 'user.conf': 'base = "https://x.test"', 'project.conf': 'acadus.ai.http.base-url = ${base}"/v1"' });
add('substitution', 'optional-env-override-idiom-unset', { 'reference.conf': SMALL_REF, 'user.conf': 'acadus.ai.provider = "claude-cli"\nacadus.ai.provider = ${?NOPE_ACADUS_SPIKE}\n' }, { typed: 'string acadus.ai.provider\n', note: 'the common default-then-environment idiom with the variable unset: the earlier value in the same file must stay' });
add('substitution', 'optional-env-override-idiom-set', { 'reference.conf': SMALL_REF, 'user.conf': 'acadus.ai.provider = "claude-cli"\nacadus.ai.provider = ${?ACADUS_SPIKE_ENV}\n' }, { typed: 'string acadus.ai.provider\n' });
add('substitution', 'optional-missing-over-fallback-layer', { 'reference.conf': SMALL_REF, 'user.conf': 'acadus.ai.provider = ${?NOPE_ACADUS_SPIKE}\n' }, { typed: 'string acadus.ai.provider\n', note: 'an optional substitution that is missing leaves the fallback layer value' });
add('substitution', 'optional-override-in-project-over-user', { 'reference.conf': SMALL_REF, 'user.conf': 'acadus.ai.provider = "user"', 'project.conf': 'acadus.ai.provider = ${?NOPE_ACADUS_SPIKE}' }, { typed: 'string acadus.ai.provider\n' });
add('substitution', 'self-reference-append', { 'user.conf': 'path = "/a"\npath = ${path}":/b"\n' });
add('substitution', 'self-reference-optional-first-use', { 'user.conf': 'path = ${?path}":/x"\n' });
add('substitution', 'self-reference-across-layers', { 'reference.conf': 'path = "/ref"\n', 'user.conf': 'path = ${path}":/user"\n' });
add('substitution', 'cycle-is-an-error', { 'user.conf': 'a = ${b}\nb = ${a}\n' });
add('substitution', 'substitution-inside-array', { 'user.conf': 'x = 1\nl = [${x}, ${x}, 3]\n' });
add('substitution', 'substitution-of-object-merged', { 'user.conf': 'base { a = 1, b = 2 }\nderived = ${base} { b = 3, c = 4 }\n' });
add('substitution', 'substitution-in-key-is-not-allowed', { 'user.conf': 'x = k\n${x} = 1\n' });
add('substitution', 'quoted-dollar-is-literal', { 'user.conf': 'a = "${not.a.sub}"\nb = "$"\n' });
add('substitution', 'dollar-literal-unquoted', { 'user.conf': 'a = cost$5\n' });

// ---- += ------------------------------------------------------------------------------------------------------
add('append', 'plus-equals-new-key', { 'user.conf': 'items += 1\nitems += 2\n' });
add('append', 'plus-equals-existing-array', { 'user.conf': 'items = [1]\nitems += 2\nitems += 3\n' });
add('append', 'plus-equals-cross-layer', { 'reference.conf': SMALL_REF, 'user.conf': 'acadus.list += 3\n' }, { note: 'expands to a self-reference that resolves against the fallback layer' });
add('append', 'plus-equals-nested-path', { 'user.conf': 'a.b.items += "x"\na.b.items += "y"\n' });
add('append', 'plus-equals-on-non-array-is-an-error', { 'user.conf': 'items = 5\nitems += 1\n' });
add('append', 'plus-equals-object-element', { 'user.conf': 'l = []\nl += {a = 1}\nl += {b = 2}\n' });

// ---- Includes ------------------------------------------------------------------------------------------------
add('include', 'include-quoted-relative', { 'user.conf': 'include "other.conf"\nb = 2\n', 'other.conf': 'a = 1\nb = 1\n' });
add('include', 'include-file-form', { 'user.conf': 'include file("other.conf")\nb = 2\n', 'other.conf': 'a = 1\n' });
add('include', 'include-order-later-key-wins', { 'user.conf': 'a = 0\ninclude "other.conf"\n', 'other.conf': 'a = 1\n' });
add('include', 'include-inside-object', { 'user.conf': 'sect { include "other.conf"\n z = 9 }\n', 'other.conf': 'a = 1\n' });
add('include', 'include-missing-is-ignored', { 'user.conf': 'include "nope.conf"\na = 1\n' });
add('include', 'include-required-missing-is-an-error', { 'user.conf': 'include required("nope.conf")\na = 1\n' });
add('include', 'include-subdirectory-relative', { 'user.conf': 'include "sub/inner.conf"\n', 'sub/inner.conf': 'include "sibling.conf"\nx = 1\n', 'sub/sibling.conf': 'y = 2\n' }, { note: 'a nested include resolves relative to the including file' });
add('include', 'include-substitution-sees-including-file', { 'user.conf': 'v = 7\ninclude "other.conf"\n', 'other.conf': 'w = ${v}\n' });
add('include', 'include-with-spaces-in-path', { 'user.conf': 'include "my dir/o ther.conf"\n', 'my dir/o ther.conf': 'a = 1\n' });
add('include', 'include-cycle', { 'user.conf': 'include "a.conf"\n', 'a.conf': 'include "user.conf"\nx = 1\n' });
add('include', 'include-json-file', { 'user.conf': 'include "data.json"\n', 'data.json': '{"k": [1, 2]}' });
add('include', 'include-url-form-is-not-fetched', { 'user.conf': 'include url("http://127.0.0.1:9/x.conf")\na = 1\n' }, { note: 'an unreachable URL include is skipped silently by Typesafe' });

// ---- Units (read through typed accessors) ----------------------------------------------------------------------
add('units', 'durations', {
  'user.conf': 'a = 10s\nb = "10 seconds"\nc = 500ms\nd = 2m\ne = 1.5h\nf = 3d\ng = 100\nh = "1 minute"\ni = 1us\nj = 5 ns\n',
}, { typed: 'duration-ms a\nduration-ms b\nduration-ms c\nduration-ms d\nduration-ms e\nduration-ms f\nduration-ms g\nduration-ms h\nduration-ms i\nduration-ms j\n' });
add('units', 'durations-invalid', { 'user.conf': 'a = 10 parsecs\nb = abc\nc = 5S\n' }, { typed: 'duration-ms a\nduration-ms b\nduration-ms c\n' });
add('units', 'byte-sizes', {
  'user.conf': 'a = 512M\nb = "1 GiB"\nc = 10kB\nd = 100\ne = 1.5K\nf = 2 megabytes\ng = 64KiB\nh = 3 b\n',
}, { typed: 'bytes a\nbytes b\nbytes c\nbytes d\nbytes e\nbytes f\nbytes g\nbytes h\n' });
add('units', 'byte-sizes-invalid', { 'user.conf': 'a = 10 KB\nb = -5M\nc = x\n' }, { typed: 'bytes a\nbytes b\nbytes c\n' });
add('units', 'typed-accessors-on-numbers', { 'user.conf': 'a = 5\nb = 2.5\nc = "7"\nd = "true"\ne = "x"\n' }, { typed: 'int a\ndouble b\nint c\nbool d\nstring a\nstring e\nint b\ndouble e\nbool a\n' });

// ---- Broken input (the layer is ignored by AcadusConfig) -----------------------------------------------------------------------------
add('errors', 'unclosed-brace', { 'reference.conf': SMALL_REF, 'user.conf': 'acadus { ai { provider = "none"\n' });
add('errors', 'unclosed-quote', { 'reference.conf': SMALL_REF, 'user.conf': 'a = "oops\nb = 1\n' });
add('errors', 'missing-value', { 'reference.conf': SMALL_REF, 'user.conf': 'a =\nb = 1\n' });
add('errors', 'stray-closing-brace', { 'reference.conf': SMALL_REF, 'user.conf': 'a = 1\n}\n' });
add('errors', 'garbage', { 'reference.conf': SMALL_REF, 'user.conf': '<<<>>> not hocon ???\n' });
add('errors', 'yaml-style-colon-list', { 'reference.conf': SMALL_REF, 'user.conf': 'a:\n  - 1\n  - 2\n' });
add('errors', 'toml-style-table', { 'reference.conf': SMALL_REF, 'user.conf': '[acadus.ai]\nprovider = "none"\n' });
add('errors', 'duplicate-layer-error-in-project-only', { 'reference.conf': SMALL_REF, 'user.conf': 'acadus.ai.provider = "claude-cli"', 'project.conf': 'acadus { ai { provider = ' });
add('errors', 'binary-nul-bytes', { 'user.conf': 'a = 1\u0000\nb = 2\n' });
add('errors', 'very-deep-nesting', { 'user.conf': '{'.repeat(200).replace(/\{/g, 'a{') + 'x=1' + '}'.repeat(200) + '\n' });
add('errors', 'big-file-many-keys', { 'user.conf': Array.from({ length: 500 }, (_, i) => `k${i}.v = ${i}`).join('\n') + '\n' });
