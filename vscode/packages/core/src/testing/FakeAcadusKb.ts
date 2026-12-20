import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface FakeAcadusKbOptions {
  /** What `--version` prints after the name. Default `1.1.0`. */
  version?: string;
  /** Switches the `contribute` command on, as in a build that has it. */
  contribute?: boolean;
  /** Switches `ideation` on (default true). */
  ideation?: boolean;
  /** Whether `result add` reads `acadus-run/2` exports (default true); otherwise it answers "unknown run export format". */
  runExport2?: boolean;
  /** Whether `result add` knows `--experiment` (default true); otherwise "unrecognized arguments". */
  experimentBundle?: boolean;
  /** Whether `ideation session new` takes `--seed` (default false). */
  sessionSeed?: boolean;
  /** Whether `serve` lists `--read-only` in its help (default false). */
  readOnlyMcp?: boolean;
}

/** The fake's behaviour, as the script reads it. */
interface Config {
  version: string;
  contribute: boolean;
  ideation: boolean;
  export2: boolean;
  bundle: boolean;
  seed: boolean;
  readOnly: boolean;
}

/**
 * A scripted stand-in for the acadus-kb CLI (Kotlin: `FakeAcadusKb`). It answers `--version`, `init`,
 * `agent install`, `sync --plan`, `add --plan`, `kind show`, `upstreams`, `pull`, `contribute`, `ideation ...`,
 * `serve web` (a tiny server with `/healthz`) and `serve mcp` (a stdio JSON-RPC echo). Every call's
 * arguments go to {@link calls}, and every call's access-token environment variables (names starting with
 * `ACADUS_PAT_`, and `ACADUS_WEB_TOKEN`) go to {@link environments}, so a test can assert that a token reached the process through
 * its environment and never through its arguments.
 *
 * `ideation result add` reads the `--run` export (and asks "who is acting?" for a statement that contains NOUSER unless `--user=` is given), answers with a result id and a status proposal as
 * acadus-kb does, and fails when the statement contains FAIL (and with acadus-kb's "unknown run export
 * format" for an `acadus-run/2` file unless `runExport2`). `pull` behaves as {@link pullMode} says: `ok`
 * (default), `stale401` (the server refused the token), or `offline`. An `[[upstreams]]` entry named
 * `reject-me` makes `upstreams` fail, to exercise the extension undoing a change acadus-kb will not read.
 * The script is Node, so it runs the same on every platform.
 */
export class FakeAcadusKb {
  /** Absolute path to execute. On Windows this is a `.cmd` shim. */
  readonly executable: string;

  private constructor(
    readonly dir: string,
    executable: string,
    private readonly scriptPath: string,
  ) {
    this.executable = executable;
  }

  static async create(dir: string, options: FakeAcadusKbOptions = {}): Promise<FakeAcadusKb> {
    await mkdir(dir, { recursive: true });
    const config: Config = {
      version: options.version ?? '1.1.0',
      contribute: options.contribute ?? false,
      ideation: options.ideation ?? true,
      export2: options.runExport2 ?? true,
      bundle: options.experimentBundle ?? true,
      seed: options.sessionSeed ?? false,
      readOnly: options.readOnlyMcp ?? false,
    };
    const scriptPath = path.join(dir, process.platform === 'win32' ? 'acadus-kb.cjs' : 'acadus-kb');
    await writeFile(scriptPath, SCRIPT.replace('__CONFIG__', JSON.stringify(config)), 'utf8');
    let executable = scriptPath;
    if (process.platform === 'win32') {
      executable = path.join(dir, 'acadus-kb.cmd');
      await writeFile(
        executable,
        `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`,
        'utf8',
      );
    } else await chmod(scriptPath, 0o755);
    return new FakeAcadusKb(dir, executable, scriptPath);
  }

  private async lines(name: string): Promise<string[]> {
    try {
      return (await readFile(path.join(this.dir, name), 'utf8'))
        .split('\n')
        .filter((l) => l !== '');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  /** The arguments of every call, oldest first (the program name is not included). */
  async calls(): Promise<string[][]> {
    return (await this.lines('calls.log')).map((l) => JSON.parse(l) as string[]);
  }

  /** One object per call: the call's token variables (`ACADUS_PAT_*`), name to value. */
  async environments(): Promise<Record<string, string>[]> {
    return (await this.lines('env.log')).map((l) => JSON.parse(l) as Record<string, string>);
  }

  /** The `--statement` of the last `ideation result add`, as the fake's parser read it. */
  async lastStatement(): Promise<string | undefined> {
    try {
      return await readFile(path.join(this.dir, 'statement.log'), 'utf8');
    } catch {
      return undefined;
    }
  }

  /** The `format` of each run export `result add` was given, oldest first. */
  exportFormats(): Promise<string[]> {
    return this.lines('formats.log');
  }

  /** The `--experiment` bundle path of each `result add` that carried one, oldest first. */
  experimentBundles(): Promise<string[]> {
    return this.lines('bundles.log');
  }

  /** How many `--run` exports each `result add` was given, oldest first. */
  async runCounts(): Promise<number[]> {
    return (await this.lines('runcounts.log')).map(Number);
  }

  /** One entry per `ideation suggest` or `propose-edit` call: `{command, args}`, the values as `--flag=value`. */
  async proposalCalls(): Promise<{ command: string; args: string[] }[]> {
    return (await this.lines('proposals.log')).map(
      (l) => JSON.parse(l) as { command: string; args: string[] },
    );
  }

  /** What `ideation trajectory IDEA` answers for the idea named in the JSON's `idea.id` (any other idea: no such idea). */
  async setTrajectory(json: string | object): Promise<void> {
    await writeFile(
      path.join(this.dir, 'trajectory.json'),
      typeof json === 'string' ? json : JSON.stringify(json),
    );
  }

  /** What `ideation result show` answers, whatever the id. */
  async setResultShow(json: string | object): Promise<void> {
    await writeFile(
      path.join(this.dir, 'result-show.json'),
      typeof json === 'string' ? json : JSON.stringify(json),
    );
  }

  /** The arguments after `ideation session new` of each such call, oldest first. */
  async sessionCalls(): Promise<string[][]> {
    return (await this.lines('sessions.log')).map((l) => JSON.parse(l) as string[]);
  }

  /** The arguments after `ideation say` of each call that was not a `--plan`: a turn, which a real acadus-kb pays a model for. */
  async sayCalls(): Promise<string[][]> {
    return (await this.lines('says.log')).map((l) => JSON.parse(l) as string[]);
  }

  /** What `agent install` does: `success` (default), `partial` (the skill landed, Claude Code was not reachable), or `failure`. */
  async agentMode(mode: 'success' | 'partial' | 'failure'): Promise<void> {
    await writeFile(path.join(this.dir, 'agent-mode'), mode);
  }

  /** The process id of the last `serve web` the fake ran, or `undefined`. */
  async serverPid(): Promise<number | undefined> {
    try {
      return Number(await readFile(path.join(this.dir, 'serve.pid'), 'utf8'));
    } catch {
      return undefined;
    }
  }

  /** `ok` (default), `stale401`, or `offline`. */
  async pullMode(mode: 'ok' | 'stale401' | 'offline'): Promise<void> {
    await writeFile(path.join(this.dir, 'pull-mode'), mode);
  }

  /**
   * A `via` program that stands in for `docker exec -i NAME` or `ssh HOST`: it drops the `acadus-kb` word
   * the extension appends and runs this fake, logging what it was asked to run in `via.log`. Use
   * `[via]` as the command prefix. Returns its path.
   */
  async via(): Promise<string> {
    const logPath = path.join(this.dir, 'via.log');
    const source = `#!/usr/bin/env node
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, args.join(' ') + '\\n');
const r = spawnSync(process.execPath, [${JSON.stringify(this.scriptPath)}, ...args.slice(1)], { stdio: 'inherit' });
process.exit(r.status === null ? 1 : r.status);
`;
    const scriptPath = path.join(this.dir, process.platform === 'win32' ? 'via.cjs' : 'via');
    await writeFile(scriptPath, source, 'utf8');
    if (process.platform === 'win32') {
      const shim = path.join(this.dir, 'via.cmd');
      await writeFile(shim, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`, 'utf8');
      return shim;
    }
    await chmod(scriptPath, 0o755);
    return scriptPath;
  }

  /** What `via` was asked to run, one call per entry, arguments joined by spaces. */
  viaCalls(): Promise<string[]> {
    return this.lines('via.log');
  }
}

const SCRIPT = `#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const CONFIG = __CONFIG__;
const here = __dirname;
const argv = process.argv.slice(2);
const log = (name, text) => fs.appendFileSync(path.join(here, name), text + '\\n');
const read = (name) => { try { return fs.readFileSync(path.join(here, name), 'utf8'); } catch { return null; } };
const out = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
const fail = (value, code = 1) => { out(value); process.exit(code); };

log('calls.log', JSON.stringify(argv));
const tokens = {};
for (const [k, v] of Object.entries(process.env)) if (k.startsWith('ACADUS_PAT_') || k === 'ACADUS_WEB_TOKEN') tokens[k] = v;
log('env.log', JSON.stringify(tokens));

let args = argv;
if (args.length === 1 && args[0] === '--version') { process.stdout.write('acadus-kb ' + CONFIG.version + '\\n'); process.exit(0); }
if (args.length === 2 && args[1] === '--help') {
  if (args[0] === 'contribute' && !CONFIG.contribute) {
    process.stderr.write("usage: acadus-kb [-h] ...\\nacadus-kb: error: argument command: invalid choice: 'contribute'\\n");
    process.exit(2);
  }
  if (args[0] === 'ideation' && !CONFIG.ideation) {
    process.stderr.write("usage: acadus-kb [-h] ...\\nacadus-kb: error: argument command: invalid choice: 'ideation'\\n");
    process.exit(2);
  }
  process.stdout.write('usage: acadus-kb ' + args[0] + (args[0] === 'serve' && CONFIG.readOnly ? ' [--read-only]' : '') + '\\n');
  process.exit(0);
}
if (args[0] === 'ideation' && args[1] === 'session' && args[2] === 'new' && args[args.length - 1] === '--help') {
  process.stdout.write('usage: acadus-kb ideation session new [-h] [-q] [--title TITLE]' + (CONFIG.seed ? ' [--seed TEXT]' : '') + ' [--group] [--user EMAIL]\\n');
  process.exit(0);
}
let kb = null;
if (args[0] === '--kb') { kb = args[1]; args = args.slice(2); }
if (args[0] === '-q') args = args.slice(1);
const cmd = args[0];

function upstreams() {
  if (kb === null) return [];
  let text;
  try { text = fs.readFileSync(path.join(kb, 'acadus-kb.toml'), 'utf8'); } catch { return []; }
  const result = [];
  for (const raw of text.split('[[upstreams]]').slice(1)) {
    const block = raw.split(/\\n\\[/)[0];
    const entry = {};
    for (const m of block.matchAll(/^(\\w+)\\s*=\\s*"([^"]*)"/gm)) entry[m[1]] = m[2];
    result.push(entry);
  }
  return result;
}

// argparse takes --name=value and --name value; a value that starts with "-" only works in the first form.
function opt(name) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith(name + '=')) return a.slice(name.length + 1);
    if (a === name) {
      if (i + 1 >= args.length || args[i + 1].startsWith('-')) fail({ status: 'failure', reason: 'argument ' + name + ': expected one argument' }, 2);
      return args[i + 1];
    }
  }
  return null;
}
function optEq(name) {
  for (const a of args) if (a.startsWith(name + '=')) return a.slice(name.length + 1);
  return '';
}

if (cmd === 'init') {
  const root = args[1];
  fs.mkdirSync(root, { recursive: true });
  const name = args[args.indexOf('--name') + 1];
  fs.writeFileSync(path.join(root, 'acadus-kb.toml'), '[kb]\\nname = "' + name + '"\\n');
  fs.mkdirSync(path.join(root, 'papers'), { recursive: true });
  out({ status: 'success', root });
} else if (cmd === 'agent') {
  const mode = (read('agent-mode') || 'success').trim();
  if (mode === 'failure') fail({ status: 'failure', reason: 'could not write the skill' });
  const skill = path.join(process.cwd(), '.claude', 'skills', 'acadus-kb');
  fs.mkdirSync(skill, { recursive: true });
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\\nname: acadus-kb\\n---\\n');
  if (mode === 'partial') fail({ status: 'partial', steps: ['copy the skill'] });
  out({ status: 'success', steps: ['copy the skill', 'claude mcp add --scope local acadus-kb'] });
} else if (cmd === 'kind') {
  out({ status: 'success', kind: 'personal' });
} else if ((cmd === 'sync' || cmd === 'add') && args.includes('--plan')) {
  out({ status: 'success', plan: { intake: 2, cards_planned: 3, estimated_cost_usd: 0.75 } });
} else if (cmd === 'sync' || cmd === 'add') {
  out({ status: 'success', ran: cmd });
} else if (cmd === 'upstreams') {
  const ups = upstreams();
  if (ups.some((u) => u.name === 'reject-me')) fail({ status: 'failure', reason: 'upstreams entry 1: the name reject-me is not accepted' });
  out({ status: 'success', upstreams: ups.map((u) => ({ name: u.name, source: u.url || u.path })) });
} else if (cmd === 'pull') {
  const mode = (read('pull-mode') || 'ok').trim();
  const wanted = args.length > 1 ? args[1] : null;
  const results = [];
  for (const u of upstreams()) {
    if (wanted && u.name !== wanted) continue;
    const env = u.token_env;
    if (mode === 'ok' && u.url && env && !process.env[env]) results.push({ name: u.name, status: 'failed', reason: 'the environment variable ' + env + ' is not set' });
    else if (mode === 'stale401') results.push({ name: u.name, status: 'stale', reason: '127.0.0.1:1 answered 401 (the token is not accepted or cannot read this knowledge base)' });
    else if (mode === 'offline') results.push({ name: u.name, status: 'offline', reason: 'offline: the network is switched off' });
    else results.push({ name: u.name, status: 'pulled', papers: 3, concepts: 2 });
  }
  const ok = results.every((r) => r.status === 'pulled');
  out({ status: ok ? 'success' : 'partial', upstreams: results, pruned: [] });
  process.exit(ok ? 0 : 1);
} else if (cmd === 'contribute') {
  out({ status: 'success', message: 'filed contribute-paper proposal in ' + args[args.indexOf('--to') + 1] });
} else if (cmd === 'ideation' && args[1] === 'result' && args[2] === 'add') {
  const bundleArgs = args.filter((a) => a.startsWith('--experiment'));
  if (bundleArgs.length > 0 && !CONFIG.bundle) {
    process.stderr.write('usage: acadus-kb ideation result add [-h]\\nacadus-kb ideation result add: error: unrecognized arguments: ' + bundleArgs.join(' ') + '\\n');
    process.exit(2);
  }
  if (bundleArgs.length > 0) log('bundles.log', bundleArgs[0].split('=').slice(1).join('='));
  log('runcounts.log', String(args.filter((a) => a.startsWith('--run')).length));
  const exported = JSON.parse(fs.readFileSync(opt('--run'), 'utf8'));
  log('formats.log', exported.format || '');
  if (exported.format === 'acadus-run/2' && !CONFIG.export2) fail({ status: 'failure', error: "unknown run export format 'acadus-run/2'; this acadus-kb reads 'acadus-run/1'" });
  if (opt('--statement').includes('NOUSER') && !optEq('--user')) fail({ status: 'failure', reason: 'who is acting? pass --user EMAIL or set ACADUS_USER (this knowledge base has no git user.email)' });
  if (opt('--statement').includes('FAIL')) fail({ status: 'failure', reason: 'result add: the run did not pass' });
  const tests = opt('--tests') || exported.tests[0].idea + '@' + exported.tests[0].version;
  fs.writeFileSync(path.join(here, 'statement.log'), opt('--statement'));
  out({ status: 'success', result: { id: 'result-fake-nk2cvj', outcome: opt('--outcome'), tests_ref: tests, runs: args.filter((a) => a.startsWith('--run')).length }, status_proposal: { filed: true, proposal: 'prop-1', previous: 'draft', status: 'tested' } });
} else if (cmd === 'ideation' && args[1] === 'show') {
  if (args[2].includes('missing')) fail({ status: 'failure', error: 'no idea ' + args[2] });
  out({ status: 'success', kind: 'idea', id: args[2],
    frontmatter: { idea_id: args[2], type: 'hypothesis', title: 'Trust probe', statement: 'Developers calibrate trust better when uncertainty is shown.', status: 'active', version: 2 },
    current: { version: 2, type: 'hypothesis', statement: 'Developers calibrate trust better when uncertainty is shown.' },
    grounding: [{ target: 'lovelace2024trust-5nqmw5#c3', relation: 'supports', evidence: 'showing uncertainty improved calibration' }],
    ref: 'acadus-kb:kb-3vw0f207sqhmnf7wbj3bk3fda8/' + args[2] + '@2' });
} else if (cmd === 'ideation' && args[1] === 'trajectory') {
  const custom = read('trajectory.json');
  if (custom !== null) {
    const body = JSON.parse(custom);
    if (body.idea.id !== args[2]) fail({ status: 'failure', error: "no idea '" + args[2] + "'" });
    out(body);
  } else {
    out({ status: 'success', events: [{ at: '2026-10-01T10:00:00Z', kind: 'version', version: 1, statement: 'First statement' }, { at: '2026-10-02T10:00:00Z', kind: 'version', version: 2, statement: 'Second statement' }] });
  }
} else if (cmd === 'ideation' && args[1] === 'result' && args[2] === 'show') {
  const shown = read('result-show.json');
  if (shown !== null) process.stdout.write(shown.trim() + '\\n');
  else fail({ status: 'failure', error: "no result '" + args[3] + "'" });
} else if (cmd === 'ideation' && args[1] === 'session' && args[2] === 'new') {
  log('sessions.log', JSON.stringify(args.slice(3)));
  const title = args.filter((a) => a.startsWith('--title='));
  if (JSON.stringify(args).includes('NOSESSION')) fail({ status: 'failure', reason: 'a group session needs a shared knowledge base' });
  out({ status: 'success', session: 'session-20261031-fake01', title: title.length > 0 ? title[0].split('=').slice(1).join('=') : '', kind: 'chat' });
} else if (cmd === 'ideation' && args[1] === 'say') {
  if (args.includes('--plan')) {
    out({ status: 'success', plan: true, session: args[3], estimate: { reply_usd: 0.0521, extract_usd: 0.0128, total_usd: 0.0649 }, turn_budget_usd: 0.5 });
  } else {
    log('says.log', JSON.stringify(args.slice(2)));
    if (JSON.stringify(args).includes('FAILSAY')) fail({ status: 'failure', reason: 'the model did not answer' });
    out({ status: 'success', session: args[2], reply: 'ok' });
  }
} else if (cmd === 'ideation' && args[1] === 'list') {
  out({ status: 'success', ideas: [{ id: 'idea-trust-probe-l5hip2', type: 'hypothesis', status: 'active', version: 2, title: 'Trust probe' }], total: 1 });
} else if (cmd === 'ideation' && (args[1] === 'suggest' || args[1] === 'propose-edit')) {
  const kind = args[1] === 'suggest' ? 'ideation-suggest' : 'ideation-edit';
  log('proposals.log', JSON.stringify({ command: args[1], args: args.slice(2) }));
  const blob = JSON.stringify(args);
  if (blob.includes('NOUSER') && !optEq('--user')) fail({ status: 'failure', reason: 'who is acting? pass --user EMAIL or set ACADUS_USER (this knowledge base has no git user.email)' });
  if (blob.includes('BROKEN')) fail({ status: 'failure', error: 'the idea moved to a later version' });
  const n = (read('proposals.log') || '').split('\\n').filter((l) => l !== '').length;
  if (blob.includes('DUP')) out({ status: 'success', filed: false, note: 'dropped before' });
  else out({ status: 'success', proposal: '2026-10-31-' + kind + '-p' + n, filed: true });
} else if (cmd === 'serve' && args[1] === 'web') {
  const http = require('node:http');
  const port = Number(args[args.indexOf('--port') + 1]);
  fs.writeFileSync(path.join(here, 'serve.pid'), String(process.pid));
  http.createServer((req, res) => {
    if (req.url === '/__crash') process.exit(1);
    res.statusCode = req.url === '/healthz' ? 200 : 404;
    res.end('ok');
  }).listen(port, '127.0.0.1');
} else if (cmd === 'serve' && args[1] === 'mcp') {
  let buffer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf('\\n')) >= 0) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      if (line.trim() === '') continue;
      const message = JSON.parse(line);
      if (message.id === undefined) continue;
      const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\\n');
      if (message.method === 'initialize') reply({ protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'fake-acadus-kb', version: '1' } });
      else if (message.method === 'tools/call') {
        const { name, arguments: a } = message.params;
        if (name === 'broken') reply({ isError: true, content: [{ type: 'text', text: 'the tool broke' }] });
        else if (name === 'refused') reply({ content: [{ type: 'text', text: JSON.stringify({ status: 'failure', reason: 'who is acting?' }) }] });
        else if (name === 'prose') reply({ content: [{ type: 'text', text: 'not json' }] });
        else if (name === 'protocol-error') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32602, message: 'bad params' } }) + '\\n');
        else if (name === 'silent') { /* never answers */ }
        else reply({ content: [{ type: 'text', text: JSON.stringify({ status: 'success', tool: name, arguments: a }) }] });
      } else reply({});
    }
  });
  process.stdin.on('end', () => process.exit(0));
} else {
  fail({ status: 'failure', reason: 'unknown command ' + cmd });
}
`;
