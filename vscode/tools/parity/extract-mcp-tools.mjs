#!/usr/bin/env node
// Extracts the `acadus_*` MCP tool catalogue from the Kotlin plugin's *Toolset.kt files.
//
// Usage: node extract-mcp-tools.mjs <path to the jetbrains folder> [output.json]
//
// Everything in the output that can be read from the source is read from the source:
// tool names (@McpTool(name = ...)), descriptions (@McpDescription string constants joined
// with +, Kotlin escapes resolved), parameters (name, Kotlin type, default, description),
// result types and their fields (@Serializable data classes anywhere under src/main/kotlin),
// and whether the tool body calls confirmWithUser (brave mode skips that prompt).
//
// Judgement calls that cannot be read from the code (does the tool change the project, which
// tools form a propose/apply pair, free-text notes) live in the ANNOTATIONS table below. The
// script fails if a tool has no annotation or an annotation names a tool that does not exist,
// so adding or removing a tool in Kotlin forces a review here.
//
// The script fails loudly (exit code 1) when the tool count is not EXPECTED_TOOLS, when a
// description or a default cannot be evaluated, or when a type cannot be resolved.

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const EXPECTED_TOOLS = 85;
const EXPECTED_TOOLSETS = 17;
const KOTLIN_ROOT = 'src/main/kotlin/io/acadus';

// ---------------------------------------------------------------------------------------
// Human annotations, one per tool.
//   mutates:  the tool changes project files, IDE settings, secrets or an external system
//             (Overleaf, the knowledge base, a remote host) when it succeeds.
//   callsModel: the tool can start a model or agent call (costs money or subscription use).
//   propose:  { role, pairWith, mechanism } for the propose/apply (or estimate/run) pairs.
//   notes:    short facts a porter needs that the signature does not show.
// ---------------------------------------------------------------------------------------
const pair = (role, pairWith, mechanism) => ({ role, pairWith, mechanism });
// confirmWhen: set only where the confirmWithUser call is conditional; otherwise every call confirms.
const CONFIRM_WHEN = {
  acadus_update_setting:
    'only when the setting chooses a program Acadus runs (Setting.choosesExecutable)',
  acadus_implementation_feedback: 'only when confirm is true and there is at least one draft',
  acadus_discuss_result:
    'first prompt when session is empty (starting a session); second prompt only when send is true (sending the seed as a turn, names the estimated cost)',
  acadus_regenerate:
    'after the runner/target check and producer resolution have passed; before any run starts',
};
const ANNOTATIONS = {
  acadus_status: {
    mutates: false,
    notes:
      'With reindex true it rebuilds the in-memory provenance graph and recomputes staleness first.',
  },
  acadus_list_artifacts: { mutates: false },
  acadus_list_producers: { mutates: false },
  acadus_explain_freshness: { mutates: false },
  acadus_list_bindings: { mutates: false },
  acadus_verify_values: { mutates: false },
  acadus_list_runs: { mutates: false },
  acadus_read_run_log: { mutates: false },

  acadus_detect_artifacts: { mutates: false },
  acadus_declare_artifact: {
    mutates: true,
    notes: 'Writes .acadus/manifest.yaml and rebuilds the graph synchronously.',
  },
  acadus_register_producer: {
    mutates: true,
    notes: 'Writes .acadus/manifest.yaml and rebuilds the graph synchronously.',
  },

  acadus_regenerate: {
    mutates: true,
    propose: pair(
      'propose',
      ['acadus_list_pending_rewrites', 'acadus_apply_rewrite', 'acadus_discard_rewrite'],
      'session',
    ),
    callsModel: true,
    notes:
      'Runs project code. Proposed rewrites are parked in AcadusMcpSession under ids rw1, rw2, ... and never applied automatically.',
  },
  acadus_regenerate_all_stale: {
    mutates: true,
    propose: pair(
      'propose',
      ['acadus_list_pending_rewrites', 'acadus_apply_rewrite', 'acadus_discard_rewrite'],
      'session',
    ),
    callsModel: true,
    notes: 'Runs project code in dependency order.',
  },
  acadus_propagate_from_outputs: {
    mutates: true,
    notes: 'No confirmation and no rewrite proposals; adopts outputs already on disk.',
  },
  acadus_list_pending_rewrites: {
    mutates: false,
    propose: pair('inspect', ['acadus_regenerate', 'acadus_apply_rewrite'], 'session'),
  },
  acadus_apply_rewrite: {
    mutates: true,
    propose: pair('apply', ['acadus_regenerate', 'acadus_regenerate_all_stale'], 'session'),
    notes: 'Skipped with a reason (applied false) when the passage changed since it was proposed.',
  },
  acadus_discard_rewrite: {
    mutates: false,
    propose: pair('discard', ['acadus_regenerate', 'acadus_regenerate_all_stale'], 'session'),
    notes: "rewriteId 'all' discards every pending rewrite. Session state only.",
  },

  acadus_targets: { mutates: false },
  acadus_check_target: {
    mutates: false,
    notes: 'Reaches the target host (ssh targets), hence the confirmation.',
  },

  acadus_compile_manuscript: {
    mutates: true,
    notes:
      'Writes build output and records the compile so the PDF counts as current. No confirmation.',
  },
  acadus_bind_figure: {
    mutates: true,
    notes: 'Inserts a "% acadus:figure id=X" comment line into the .tex file.',
  },

  acadus_get_settings: { mutates: false },
  acadus_update_setting: {
    mutates: true,
    notes:
      'Confirmation only for settings that choose a program to run (choosesExecutable: claudeCliExecutablePath, codexExecutablePath, agentDefaultEngine, agentEngine.<role>, acadusKbExecutablePath). The check uses the key before validation.',
  },
  acadus_set_secret: {
    mutates: true,
    notes: 'Writes the IDE password safe. Values are never returned. No confirmation.',
  },
  acadus_check_environment: {
    mutates: false,
    callsModel: true,
    notes: 'includeClaudeCli makes a real headless Claude call (up to a minute). No confirmation.',
  },

  acadus_overleaf_connect: {
    mutates: true,
    notes:
      'Stores overleafRemoteUrl in project settings and the token in the password safe; token fallbacks: embedded in URL, stored for that remote, account token. No confirmation.',
  },
  acadus_overleaf_pull: {
    mutates: true,
    propose: pair(
      'propose',
      ['acadus_overleaf_show_conflict', 'acadus_overleaf_resolve_conflicts'],
      'session',
    ),
    notes:
      'Conflicts are replaced in the session on every successful pull or push. No confirmation.',
  },
  acadus_overleaf_push: {
    mutates: true,
    propose: pair(
      'propose',
      ['acadus_overleaf_show_conflict', 'acadus_overleaf_resolve_conflicts'],
      'session',
    ),
    notes: 'Pushes nothing when conflicts exist.',
  },
  acadus_overleaf_show_conflict: {
    mutates: false,
    propose: pair('inspect', ['acadus_overleaf_pull', 'acadus_overleaf_push'], 'session'),
  },
  acadus_overleaf_resolve_conflicts: {
    mutates: true,
    propose: pair('apply', ['acadus_overleaf_pull', 'acadus_overleaf_push'], 'session'),
    notes:
      'Writes files locally only; paths outside the sync root are refused. A later push sends them.',
  },

  acadus_zotero_list_libraries: { mutates: false },
  acadus_zotero_search: { mutates: false },
  acadus_zotero_list_collections: { mutates: false },
  acadus_zotero_collection_items: { mutates: false },
  acadus_bib_add_references: { mutates: true },
  acadus_bib_remove_reference: { mutates: true },
  acadus_bib_status: {
    mutates: false,
    propose: pair('inspect', ['acadus_bib_resolve_conflicts'], 'tracked-state'),
  },
  acadus_bib_resolve_conflicts: {
    mutates: true,
    propose: pair('apply', ['acadus_bib_status'], 'tracked-state'),
    notes:
      'Conflicts are recomputed from the .bib file and the tracked entries, not parked in the session.',
  },
  acadus_submission_check: {
    mutates: true,
    notes:
      'Runs acadus-kb submit-check and adds the results findings. Saves documents and, unless compile is false, compiles when the PDF is out of date. Looks references up in Crossref, OpenAlex and arXiv; no model call, no confirmation.',
  },
  acadus_check_citations: {
    mutates: false,
    notes:
      'Runs acadus-kb cite-check (3.0.0 or later) and returns its JSON report. Reads the .bib file and looks entries up in Crossref, OpenAlex and arXiv; no model call, no confirmation.',
  },

  acadus_list_templates: { mutates: false },
  acadus_initialize_project: {
    mutates: true,
    notes: 'Creates only what is missing. With dryRun true it changes nothing. No confirmation.',
  },
  acadus_prepare_template_migration: {
    mutates: false,
    propose: pair(
      'propose',
      ['acadus_apply_template_migration', 'acadus_discard_template_migration'],
      'session',
    ),
    callsModel: true,
    notes:
      'Writes a shadow copy only; the real manuscript is untouched until apply. One pending migration at a time.',
  },
  acadus_apply_template_migration: {
    mutates: true,
    propose: pair('apply', ['acadus_prepare_template_migration'], 'session'),
  },
  acadus_discard_template_migration: {
    mutates: false,
    propose: pair('discard', ['acadus_prepare_template_migration'], 'session'),
  },
  acadus_list_skills: { mutates: false },
  acadus_install_skill: { mutates: true, notes: 'Writes or removes .claude/skills/<id>/.' },

  acadus_kb_status: { mutates: false },
  acadus_kb_create: { mutates: true },
  acadus_kb_link: { mutates: true },
  acadus_kb_connect_agents: {
    mutates: true,
    notes:
      'Writes the acadus-kb skill, a project-scoped MCP server entry for Claude Code, and a CLAUDE.md section.',
  },
  acadus_kb_open: {
    mutates: false,
    notes:
      'Opens the IDE editor tab and may start the knowledge base web UI process. No confirmation.',
  },
  acadus_kb_pull: { mutates: true },
  acadus_kb_contribute: { mutates: true, notes: 'Sends data to a shared knowledge base.' },
  acadus_kb_plan_sync: {
    mutates: false,
    propose: pair('propose', ['acadus_kb_sync'], 'estimate-then-run'),
    notes: 'Free; no model calls.',
  },
  acadus_kb_sync: {
    mutates: true,
    propose: pair('apply', ['acadus_kb_plan_sync'], 'estimate-then-run'),
    callsModel: true,
  },
  acadus_kb_plan_add: {
    mutates: false,
    propose: pair('propose', ['acadus_kb_add'], 'estimate-then-run'),
    notes: 'Free; no model calls.',
  },
  acadus_kb_add: {
    mutates: true,
    propose: pair('apply', ['acadus_kb_plan_add'], 'estimate-then-run'),
    callsModel: true,
  },

  acadus_export_run: {
    mutates: true,
    notes: 'Writes .acadus/exports/<run id>.json. No confirmation.',
  },
  acadus_record_result: {
    mutates: true,
    callsModel: false,
    notes:
      'Exports the run, then runs acadus-kb ideation result add. On success the IDE also offers Discuss Result.',
  },

  acadus_experiments: { mutates: false },
  acadus_experiment_status: { mutates: false },
  acadus_experiment_compare: { mutates: false },
  acadus_run_experiment: {
    mutates: true,
    notes:
      'Starts a background driver that outlives the call and the IDE. The confirmation text shows how many runs will start.',
  },
  acadus_cancel_experiment: { mutates: true, notes: 'No confirmation.' },
  acadus_record_experiment_result: {
    mutates: true,
    notes:
      'Exports run exports and a bundle through acadus-exp, then acadus-kb ideation result add, with fallbacks to older formats.',
  },

  acadus_agent_jobs: { mutates: false },
  acadus_agent_engines: {
    mutates: false,
    callsModel: true,
    notes: 'With check true the claude-cli check makes a real headless call. No confirmation.',
  },

  acadus_plan_idea: {
    mutates: true,
    propose: pair('propose', ['acadus_approve_plan'], 'plan-file'),
    callsModel: true,
    notes:
      'Writes .acadus/plans/<id>.md with status draft. No confirmation although it spends model money.',
  },
  acadus_plans: { mutates: false },
  acadus_approve_plan: { mutates: true, propose: pair('apply', ['acadus_plan_idea'], 'plan-file') },
  acadus_implement_plan: {
    mutates: true,
    callsModel: true,
    notes:
      'Creates branch acadus/<plan id> and a worktree outside the project; never pushes or merges.',
  },
  acadus_implementation_feedback: {
    mutates: true,
    propose: pair('propose-and-apply', [], 'call-with-flag'),
    notes:
      'confirm false returns drafts and files nothing and never prompts; confirm true prompts (unless brave mode) and files them in acadus-kb.',
  },
  acadus_review_implementation: { mutates: false },
  acadus_mark_plan_implemented: {
    mutates: true,
    notes: 'Refused when the branch is not merged, unless force is true. No confirmation.',
  },

  acadus_comments_list: { mutates: false },
  acadus_comments_start: {
    mutates: true,
    notes: 'Writes one file under .acadus/comments/, marked as from an agent. No confirmation.',
  },
  acadus_comments_reply: {
    mutates: true,
    notes: 'Writes one file under .acadus/comments/, marked as from an agent. No confirmation.',
  },
  acadus_check_rules: { mutates: false },
  acadus_check_text: {
    mutates: false,
    callsModel: true,
    notes:
      'Calls the model of the text-check role. Writes only its cache, .acadus/text-check.json.',
  },
  acadus_apply_rules: {
    mutates: true,
    notes:
      'Writes comments into the .tex files, .acadus/rules.json and the cache. The confirmation shows each rule with its sentence.',
  },
  acadus_suggest_wording: {
    mutates: false,
    callsModel: true,
    notes: 'Calls the model of the rewrite role. The proposals live in the memory of the server.',
  },
  acadus_accept_rules: {
    mutates: true,
    notes: 'Writes .acadus/rules.json. The confirmation shows each rule with its sentence.',
  },

  acadus_idea_trajectory: {
    mutates: false,
    notes: 'With open true it also opens the trajectory tab in the IDE.',
  },
  acadus_discuss_result: {
    mutates: true,
    propose: pair('propose-and-apply', [], 'call-with-flag'),
    callsModel: true,
    notes:
      'send false only starts a session and returns the seed text; send true also sends the seed after a second confirmation that names the estimated cost. Confirmations are skipped in brave mode.',
  },
};

// ---------------------------------------------------------------------------------------
// Kotlin scanning helpers
// ---------------------------------------------------------------------------------------

class ExtractError extends Error {}
const fail = (message) => {
  throw new ExtractError(message);
};

/** Index just past the string literal starting at src[i] (a double quote), or fail. */
function skipString(src, i) {
  if (src.startsWith('"""', i)) {
    const end = src.indexOf('"""', i + 3);
    if (end < 0) fail('unterminated raw string');
    return end + 3;
  }
  let j = i + 1;
  while (j < src.length) {
    if (src[j] === '\\') j += 2;
    else if (src[j] === '"') return j + 1;
    else j++;
  }
  return fail('unterminated string');
}

/** Index just past a comment starting at src[i], or -1 when there is none. */
function skipComment(src, i) {
  if (src.startsWith('//', i)) {
    const nl = src.indexOf('\n', i);
    return nl < 0 ? src.length : nl;
  }
  if (src.startsWith('/*', i)) {
    const end = src.indexOf('*/', i + 2);
    if (end < 0) fail('unterminated comment');
    return end + 2;
  }
  return -1;
}

/** Index of the bracket that closes the one at src[open], skipping strings and comments. */
function matching(src, open) {
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const stack = [pairs[src[open]]];
  let i = open + 1;
  while (i < src.length) {
    const c = src[i];
    if (c === '"') {
      i = skipString(src, i);
      continue;
    }
    const afterComment = skipComment(src, i);
    if (afterComment >= 0) {
      i = afterComment;
      continue;
    }
    if (c === '(' || c === '[' || c === '{') stack.push(pairs[c]);
    else if (c === ')' || c === ']' || c === '}') {
      if (c !== stack.pop()) fail(`mismatched bracket near offset ${i}`);
      if (stack.length === 0) return i;
    }
    i++;
  }
  return fail('unbalanced brackets');
}

/** Splits text at top-level commas. Each part keeps the KDoc comment that preceded it. */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let cur = '';
  let doc = null;
  let pendingDoc = null;
  let i = 0;
  const flush = () => {
    if (cur.trim()) parts.push({ text: cur.trim(), doc: doc });
    cur = '';
    doc = pendingDoc = null;
  };
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      const e = skipString(text, i);
      cur += text.slice(i, e);
      i = e;
      continue;
    }
    const cEnd = skipComment(text, i);
    if (cEnd >= 0) {
      const body = text.slice(i, cEnd);
      if (body.startsWith('/**') && !cur.trim()) {
        pendingDoc = body
          .replace(/^\/\*\*|\*\/$/g, '')
          .split('\n')
          .map((l) => l.replace(/^\s*\*?\s?/, ''))
          .join(' ')
          .trim();
      }
      i = cEnd;
      continue;
    }
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === '<') depth++;
    else if (c === '>' && text[i - 1] !== '-' && text[i - 1] !== '=') depth--;
    if (c === ',' && depth === 0) {
      flush();
      i++;
      continue;
    }
    if (!cur.trim() && pendingDoc !== null && doc === null) doc = pendingDoc;
    cur += c;
    i++;
  }
  flush();
  return parts;
}

/** First index of ch at bracket depth 0 (strings skipped), or -1. */
function topLevelIndex(text, ch) {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      i = skipString(text, i) - 1;
      continue;
    }
    if ('([{<'.includes(c)) depth++;
    else if (')]}'.includes(c) || (c === '>' && text[i - 1] !== '-' && text[i - 1] !== '='))
      depth--;
    else if (c === ch && depth === 0) {
      if (
        ch === '=' &&
        (text[i + 1] === '=' || text[i - 1] === '!' || text[i - 1] === '<' || text[i - 1] === '>')
      )
        continue;
      return i;
    }
  }
  return -1;
}

const ESCAPES = { t: '\t', b: '\b', n: '\n', r: '\r', "'": "'", '"': '"', '\\': '\\', $: '$' };

/** Value of a Kotlin expression made only of string literals joined by +. */
function evalStringConcat(expr, what) {
  let i = 0;
  let out = '';
  let seen = false;
  while (i < expr.length) {
    const c = expr[i];
    if (/\s/.test(c) || c === '+') {
      i++;
      continue;
    }
    const cEnd = skipComment(expr, i);
    if (cEnd >= 0) {
      i = cEnd;
      continue;
    }
    if (c !== '"' || expr.startsWith('"""', i))
      fail(`${what}: expected a plain string literal at "${expr.slice(i, i + 30)}"`);
    let j = i + 1;
    while (expr[j] !== '"') {
      if (j >= expr.length) fail(`${what}: unterminated string`);
      if (expr[j] === '\\') {
        const e = expr[j + 1];
        if (e === 'u') {
          out += String.fromCharCode(parseInt(expr.slice(j + 2, j + 6), 16));
          j += 6;
          continue;
        }
        if (!(e in ESCAPES)) fail(`${what}: unknown escape \\${e}`);
        out += ESCAPES[e];
        j += 2;
        continue;
      }
      if (expr[j] === '$' && /[A-Za-z_{]/.test(expr[j + 1] ?? ''))
        fail(`${what}: string template in a description`);
      out += expr[j];
      j++;
    }
    seen = true;
    i = j + 1;
  }
  if (!seen) fail(`${what}: empty expression`);
  return out;
}

// ---------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------

const PRIMITIVES = {
  String: { type: 'string' },
  Int: { type: 'integer' },
  Long: { type: 'integer' },
  Short: { type: 'integer' },
  Double: { type: 'number' },
  Float: { type: 'number' },
  Boolean: { type: 'boolean' },
  // Any JSON value, as kotlinx.serialization's JsonElement carries one (acadus_check_citations passes acadus-kb's report on).
  JsonElement: {},
};

function parseType(raw) {
  let t = raw.trim();
  const nullable = t.endsWith('?');
  if (nullable) t = t.slice(0, -1).trim();
  const m = /^([A-Za-z_][\w.]*)\s*(?:<(.*)>)?$/s.exec(t);
  if (!m) fail(`cannot parse type "${raw}"`);
  const name = m[1].split('.').pop();
  const args = m[2] ? splitTopLevel(m[2]).map((p) => parseType(p.text)) : [];
  return { raw: raw.trim(), name, args, nullable };
}

function schemaOf(type, classes, used) {
  if (PRIMITIVES[type.name]) return { ...PRIMITIVES[type.name] };
  if (['List', 'Set', 'Collection'].includes(type.name))
    return { type: 'array', items: schemaOf(type.args[0], classes, used) };
  if (type.name === 'Map') {
    if (type.args[0].name !== 'String') fail(`map with non-string keys: ${type.raw}`);
    return { type: 'object', additionalProperties: schemaOf(type.args[1], classes, used) };
  }
  if (classes.has(type.name)) {
    used.add(type.name);
    return { type: 'object', $ref: `#/types/${type.name}` };
  }
  return fail(`unresolved type ${type.raw}`);
}

function kotlinLiteral(expr, what) {
  const e = expr.trim();
  if (e === 'null') return { value: null };
  if (e === 'true') return { value: true };
  if (e === 'false') return { value: false };
  if (/^-?[\d_]+(\.\d+)?[Ll]?$/.test(e))
    return { value: Number(e.replace(/_/g, '').replace(/[Ll]$/, '')) };
  if (e === 'emptyList()' || e === 'emptySet()') return { value: [] };
  if (e === 'emptyMap()') return { value: {} };
  if (e.startsWith('"')) return { value: evalStringConcat(e, what) };
  return { value: null, unevaluated: e };
}

function parseAnnotatedDescription(text, what) {
  // text starts at "@McpDescription(" possibly preceded by whitespace
  const m = /^\s*@McpDescription\(/.exec(text);
  if (!m) return null;
  const open = m[0].length - 1;
  const close = matching(text, open);
  return {
    description: evalStringConcat(text.slice(open + 1, close), what),
    rest: text.slice(close + 1),
  };
}

// ---------------------------------------------------------------------------------------
// Source discovery
// ---------------------------------------------------------------------------------------

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (name.endsWith('.kt')) out.push(p);
  }
  return out;
}

/** All `data class Name(...)` in the plugin: name -> { fields, file }. mcp/ wins on a clash. */
function collectDataClasses(pluginRoot, files) {
  const classes = new Map();
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    const re = /\bdata class (\w+)\s*\(/g;
    let m;
    while ((m = re.exec(src))) {
      const open = m.index + m[0].length - 1;
      const close = matching(src, open);
      const fields = [];
      for (const part of splitTopLevel(src.slice(open + 1, close))) {
        const fm =
          /^(?:@\w+(?:\([^)]*\))?\s+)*(?:private\s+|internal\s+)?(?:val|var)\s+(\w+)\s*:\s*(.*)$/s.exec(
            part.text,
          );
        if (!fm) continue;
        const rest = fm[2];
        const eq = topLevelIndex(rest, '=');
        const typeText = (eq < 0 ? rest : rest.slice(0, eq)).trim();
        fields.push({
          name: fm[1],
          typeText,
          defaultText: eq < 0 ? null : rest.slice(eq + 1).trim(),
          doc: part.doc,
        });
      }
      const rel = relative(pluginRoot, file);
      const inMcp = rel.includes('/mcp/');
      if (!classes.has(m[1]) || inMcp) classes.set(m[1], { name: m[1], file: rel, fields });
    }
  }
  return classes;
}

function describeFields(cls, classes, used, warnings) {
  return cls.fields.map((f) => {
    const type = parseType(f.typeText);
    const out = {
      name: f.name,
      kotlinType: f.typeText,
      jsonSchemaType: schemaOf(type, classes, used).type,
      schema: schemaOf(type, classes, used),
      nullable: type.nullable,
      optional: f.defaultText !== null,
      default: null,
    };
    if (f.defaultText !== null) {
      const lit = kotlinLiteral(f.defaultText, `${cls.name}.${f.name} default`);
      out.default = lit.value;
      if (lit.unevaluated) {
        out.defaultKotlin = lit.unevaluated;
        warnings.push(`${cls.name}.${f.name}: default "${lit.unevaluated}" not evaluated`);
      }
    }
    if (f.doc) out.description = f.doc;
    return out;
  });
}

// ---------------------------------------------------------------------------------------
// Toolset parsing
// ---------------------------------------------------------------------------------------

function parseToolset(file, pluginRoot) {
  const src = readFileSync(file, 'utf8');
  const classMatch = /^class (Acadus\w+Toolset)\s*:\s*McpToolset/m.exec(src);
  if (!classMatch) fail(`${file}: no Toolset class`);
  const toolsetClass = classMatch[1];
  const tools = [];
  const re = /@McpTool\(name\s*=\s*"([^"]+)"\)/g;
  const starts = [];
  let m;
  while ((m = re.exec(src)))
    starts.push({ name: m[1], index: m.index, end: m.index + m[0].length });
  starts.forEach((s, k) => {
    const what = `${s.name}`;
    const bodyEnd = k + 1 < starts.length ? starts[k + 1].index : src.length;
    const chunk = src.slice(s.end, bodyEnd);
    const desc = parseAnnotatedDescription(chunk, `${what} description`);
    if (!desc) fail(`${what}: @McpDescription must follow @McpTool`);
    const fm = /^\s*suspend fun (\w+)\s*\(/.exec(desc.rest);
    if (!fm) fail(`${what}: expected "suspend fun" after the description`);
    const open = desc.rest.indexOf('(', fm.index + fm[0].length - 1);
    const close = matching(desc.rest, open);
    const paramsText = desc.rest.slice(open + 1, close);
    const afterParams = desc.rest.slice(close + 1);
    const tm = /^\s*:\s*([A-Za-z_][\w<>?,.\s]*?)\s*(?:=|\{)/s.exec(afterParams);
    if (!tm) fail(`${what}: cannot read the result type`);
    const body = afterParams.slice(tm[0].length - 1);
    const params = splitTopLevel(paramsText).map((p) => {
      let text = p.text;
      let description = null;
      for (;;) {
        const d = parseAnnotatedDescription(text, `${what} parameter description`);
        if (!d) break;
        description = d.description;
        text = d.rest.trim();
      }
      const colon = topLevelIndex(text, ':');
      if (colon < 0) fail(`${what}: bad parameter "${text}"`);
      const pname = text.slice(0, colon).trim();
      const rest = text.slice(colon + 1);
      const eq = topLevelIndex(rest, '=');
      return {
        name: pname,
        typeText: (eq < 0 ? rest : rest.slice(0, eq)).trim(),
        defaultText: eq < 0 ? null : rest.slice(eq + 1).trim(),
        description,
      };
    });
    const confirmCalls = [...body.matchAll(/confirmWithUser\(\s*("(?:[^"\\]|\\.)*")/g)].map(
      (c) => c[1],
    );
    tools.push({
      name: s.name,
      toolset: toolsetClass,
      sourceFile: relative(pluginRoot, file),
      kotlinFunction: fm[1],
      description: desc.description,
      params,
      resultTypeText: tm[1].trim(),
      confirmCalls,
      body,
    });
  });
  return tools;
}

// ---------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------

function main() {
  const [pluginRoot, outPath] = process.argv.slice(2);
  if (!pluginRoot)
    fail('usage: extract-mcp-tools.mjs <path to the jetbrains folder> [output.json]');
  const kotlinRoot = join(pluginRoot, KOTLIN_ROOT);
  const mcpDir = join(kotlinRoot, 'mcp');
  const toolsetFiles = readdirSync(mcpDir)
    .filter((n) => n.endsWith('Toolset.kt'))
    .sort()
    .map((n) => join(mcpDir, n));
  if (toolsetFiles.length !== EXPECTED_TOOLSETS)
    fail(`expected ${EXPECTED_TOOLSETS} toolset files, found ${toolsetFiles.length}`);

  const classes = collectDataClasses(pluginRoot, walk(kotlinRoot));
  const raw = toolsetFiles.flatMap((f) => parseToolset(f, pluginRoot));
  if (raw.length !== EXPECTED_TOOLS) fail(`expected ${EXPECTED_TOOLS} tools, found ${raw.length}`);

  const names = raw.map((t) => t.name);
  const dup = names.filter((n, i) => names.indexOf(n) !== i);
  if (dup.length) fail(`duplicate tool names: ${dup.join(', ')}`);
  for (const n of names) if (!n.startsWith('acadus_')) fail(`${n} does not start with acadus_`);
  const missing = names.filter((n) => !(n in ANNOTATIONS));
  const extra = Object.keys(ANNOTATIONS).filter((n) => !names.includes(n));
  if (missing.length || extra.length)
    fail(`ANNOTATIONS out of date. Missing: [${missing}] Unknown: [${extra}]`);
  for (const n of names) {
    const t = ANNOTATIONS[n];
    for (const other of t.propose?.pairWith ?? [])
      if (!names.includes(other)) fail(`${n}: pairWith ${other} is not a tool`);
  }

  // Rules from AcadusMcpToolRegistrationTest: descriptions are trimmed and contain no em or en dashes.
  for (const t of raw) {
    const texts = [t.description, ...t.params.map((p) => p.description ?? '')];
    for (const text of texts) {
      if (text !== text.trim() || text.includes('\n        '))
        fail(`${t.name}: description is not trimmed`);
      if (/[\u2014\u2013]/.test(text)) fail(`${t.name}: description contains an em or en dash`);
    }
  }

  const warnings = [];
  const used = new Set();
  const tools = raw.map((t) => {
    const ann = ANNOTATIONS[t.name];
    const parameters = t.params.map((p) => {
      const type = parseType(p.typeText);
      const schema = schemaOf(type, classes, used);
      const out = {
        name: p.name,
        kotlinType: p.typeText,
        jsonSchemaType: schema.type,
        schema,
        nullable: type.nullable,
        optional: p.defaultText !== null,
        default: null,
        description: p.description,
      };
      if (p.defaultText !== null) {
        const lit = kotlinLiteral(p.defaultText, `${t.name}.${p.name} default`);
        out.default = lit.value;
        if (lit.unevaluated)
          fail(`${t.name}.${p.name}: default "${lit.unevaluated}" cannot be evaluated`);
      }
      if (p.description === null) warnings.push(`${t.name}.${p.name}: no @McpDescription`);
      return out;
    });
    const resultType = parseType(t.resultTypeText);
    const resultSchema = schemaOf(resultType, classes, used);
    const resultClass = classes.get(resultType.name);
    const confirmed = t.confirmCalls.length > 0;
    return {
      name: t.name,
      toolset: t.toolset,
      sourceFile: t.sourceFile,
      kotlinFunction: t.kotlinFunction,
      description: t.description,
      parameters,
      resultType: resultType.name,
      resultSchema,
      resultFields: resultClass ? describeFields(resultClass, classes, used, warnings) : [],
      requiresConfirmation: confirmed,
      confirmation: confirmed
        ? {
            mechanism: 'confirmWithUser dialog (Allow/Deny)',
            calls: t.confirmCalls.length,
            when: CONFIRM_WHEN[t.name] ?? 'always',
            firstTitleKotlin: t.confirmCalls[0].slice(1, -1),
          }
        : null,
      respectsBraveMode: confirmed,
      proposeApply: ann.propose ?? null,
      mutatesProject: ann.mutates,
      callsModel: ann.callsModel ?? false,
      notes: ann.notes ?? null,
    };
  });

  // Result classes reachable from the tools (fields may reference other classes).
  const types = {};
  const queue = [...used];
  while (queue.length) {
    const n = queue.pop();
    if (n in types) continue;
    const cls = classes.get(n);
    const before = new Set(used);
    types[n] = { sourceFile: cls.file, fields: describeFields(cls, classes, used, warnings) };
    for (const u of used) if (!before.has(u)) queue.push(u);
  }
  const sortedTypes = Object.fromEntries(
    Object.entries(types).sort(([a], [b]) => a.localeCompare(b)),
  );

  const result = {
    generatedBy: 'tools/parity/extract-mcp-tools.mjs',
    source: 'jetbrains/' + KOTLIN_ROOT + '/mcp/*Toolset.kt',
    toolCount: tools.length,
    toolsetCount: new Set(tools.map((t) => t.toolset)).size,
    serverAddedParameters: [
      {
        name: 'projectPath',
        note: 'The IDE MCP server adds this argument to every tool (see AcadusMcpToolRegistrationTest, which subtracts it). It is not declared in the Kotlin signatures.',
      },
    ],
    resultRules:
      'Tool results must be @Serializable objects; a bare List result makes the IDE server drop the whole toolset (AcadusMcpToolRegistrationTest). A tool that returns String (acadus_read_run_log, acadus_set_secret) returns plain text.',
    confirmationRules:
      'confirmWithUser (mcp/McpBridge.kt) shows an Allow/Deny modal unless the MCP Server plugin brave mode is on; declining fails the call with "The user declined: <title without the Acadus: prefix>."',
    warnings,
    tools,
    types: sortedTypes,
  };
  const json = JSON.stringify(result, null, 2) + '\n';
  if (outPath) writeFileSync(outPath, json);
  else process.stdout.write(json);
  process.stderr.write(
    `ok: ${tools.length} tools in ${result.toolsetCount} toolsets, ${Object.keys(sortedTypes).length} result types, ${warnings.length} warnings\n`,
  );
  for (const w of warnings) process.stderr.write(`warning: ${w}\n`);
}

try {
  main();
} catch (e) {
  if (e instanceof ExtractError) {
    process.stderr.write(`extract-mcp-tools: ${e.message}\n`);
    process.exit(1);
  }
  throw e;
}
