// Small DevTools protocol helper for a VS Code window. usage:
//   node scripts/cdp.mts <port> <title-part> shot <file.png>
//   node scripts/cdp.mts <port> <title-part> eval '<js expression>'
//   node scripts/cdp.mts <port> <title-part> key <Enter|ArrowDown|Escape>
import { writeFileSync } from 'node:fs';
const [portArg, titlePart, action, arg] = process.argv.slice(2);
const targets = (await (await fetch(`http://localhost:${portArg}/json`)).json()) as { type: string; title: string; webSocketDebuggerUrl: string }[];
const page = targets.find((t) => t.type === 'page' && t.title.includes(titlePart!));
if (!page) throw new Error(`no window titled *${titlePart}*`);
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let nextId = 1;
const pending = new Map<number, (value: any) => void>();
ws.onmessage = (event) => { const m = JSON.parse(String(event.data)); pending.get(m.id)?.(m); };
const send = (method: string, params: object = {}) => new Promise<any>((resolve) => { const id = nextId++; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
if (action === 'shot') {
  const png = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(arg!, Buffer.from(png.result.data, 'base64'));
} else if (action === 'eval') {
  const r = await send('Runtime.evaluate', { expression: arg!, returnByValue: true });
  console.log(JSON.stringify(r.result?.result?.value ?? r.result));
} else if (action === 'key') {
  const codes: Record<string, number> = { Enter: 13, ArrowDown: 40, Escape: 27 };
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: arg, code: arg, windowsVirtualKeyCode: codes[arg!], nativeVirtualKeyCode: codes[arg!] });
}
ws.close();
