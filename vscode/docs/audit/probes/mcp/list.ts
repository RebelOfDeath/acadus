/* eslint-disable */
import { readFileSync, writeFileSync } from 'node:fs';
import { startup, TOOLS_JSON, log } from './common';

export async function run() {
  const s = await startup();
  const spec = JSON.parse(readFileSync(TOOLS_JSON, 'utf8'));
  const { tools } = await (await s.connect()).listTools();
  writeFileSync('/tmp/audit-mcp/live-tools.json', JSON.stringify(tools, null, 1));
  const live = new Map(tools.map((t: any) => [t.name, t]));
  const want = new Set(spec.tools.map((t: any) => t.name));
  log('live count', tools.length, 'spec count', spec.tools.length);
  log('missing', JSON.stringify(spec.tools.filter((t: any) => !live.has(t.name)).map((t: any) => t.name)));
  log('extra', JSON.stringify(tools.filter((t: any) => !want.has(t.name)).map((t: any) => t.name)));
  log('order same', JSON.stringify(tools.map((t: any) => t.name)) === JSON.stringify(spec.tools.map((t: any) => t.name)));
  const problems: string[] = [];
  for (const t of spec.tools) {
    const l: any = live.get(t.name);
    if (!l) continue;
    if (l.description !== t.description) problems.push(`${t.name}: description differs`);
    const props = l.inputSchema?.properties ?? {};
    const req: string[] = l.inputSchema?.required ?? [];
    const names = new Set<string>(t.parameters.map((p: any) => p.name));
    if (!props.projectPath) problems.push(`${t.name}: no projectPath`);
    for (const k of Object.keys(props)) if (k !== 'projectPath' && !names.has(k)) problems.push(`${t.name}: extra param ${k}`);
    for (const p of t.parameters) {
      const lp = props[p.name];
      if (!lp) { problems.push(`${t.name}: missing param ${p.name}`); continue; }
      const wantType = p.schema.type;
      if (lp.type !== wantType) problems.push(`${t.name}.${p.name}: type ${lp.type} want ${wantType}`);
      if (p.description && lp.description !== p.description) problems.push(`${t.name}.${p.name}: description differs: live=${JSON.stringify(lp.description)}`);
      if (!p.description && lp.description) problems.push(`${t.name}.${p.name}: unexpected description`);
      const isReq = req.includes(p.name);
      if (isReq === p.optional) problems.push(`${t.name}.${p.name}: required=${isReq} but optional=${p.optional}`);
      const a = JSON.stringify(p.schema); const b = JSON.stringify(Object.fromEntries(Object.entries(lp).filter(([k]) => k !== 'description')));
      if (a !== b) problems.push(`${t.name}.${p.name}: schema ${b} want ${a}`);
    }
    const reqExtra = req.filter((r) => r !== 'projectPath' && !names.has(r));
    if (reqExtra.length) problems.push(`${t.name}: required but not param: ${reqExtra}`);
    if (req.includes('projectPath')) problems.push(`${t.name}: projectPath required`);
  }
  log('problems', problems.length);
  for (const p of problems) log('  ', p);
  await s.close();
}
