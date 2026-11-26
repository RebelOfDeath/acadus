// Finds the custom confirmation dialog in a VS Code window over the DevTools protocol, saves a screenshot,
// and clicks a button. usage: node scripts/cdp-dialog.mts <port> <window-title-substring> <button-label> [screenshot.png]
import { writeFileSync } from 'node:fs';

const [portArg, titlePart, button, shot] = process.argv.slice(2);
const targets = (await (await fetch(`http://localhost:${portArg}/json`)).json()) as { type: string; title: string; webSocketDebuggerUrl: string }[];
const page = targets.find((t) => t.type === 'page' && t.title.includes(titlePart!));
if (!page) throw new Error(`no window titled *${titlePart}*: ${targets.map((t) => t.title).join(' | ')}`);

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let nextId = 1;
const pending = new Map<number, (value: any) => void>();
ws.onmessage = (event) => { const m = JSON.parse(String(event.data)); pending.get(m.id)?.(m); };
const send = (method: string, params: object = {}) => new Promise<any>((resolve) => { const id = nextId++; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expression: string) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value;

let text: string | null = null;
for (let i = 0; i < 50 && !text; i++) {
  text = await evaluate(`(() => { const d = document.querySelector('.monaco-dialog-box'); return d ? d.innerText : null })()`);
  if (!text) await new Promise((r) => setTimeout(r, 200));
}
if (!text) { console.log('no dialog appeared'); ws.close(); process.exit(2); }
console.log('dialog text:', JSON.stringify(text));
if (shot) {
  const png = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(shot, Buffer.from(png.result.data, 'base64'));
  console.log('screenshot', shot);
}
const clicked = await evaluate(`(() => { const b = [...document.querySelectorAll('.monaco-dialog-box .monaco-button')].find(b => b.textContent.trim() === ${JSON.stringify(button)}); if (!b) return false; b.click(); return true })()`);
console.log(`clicked "${button}":`, clicked);
ws.close();
