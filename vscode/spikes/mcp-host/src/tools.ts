import * as vscode from 'vscode';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

export interface ToolHooks {
  /** Test seam: when set, the confirmation modal is not shown and this answer is used. The real extension has no such seam. */
  autoAnswer?: () => 'allow' | 'deny' | undefined;
  log: (message: string) => void;
}

export function registerTools(server: McpServer, hooks: ToolHooks): void {
  server.registerTool(
    'acadus_spike_active_editor',
    {
      title: 'Active editor',
      description: 'Returns the file open in the active editor, its language, selection and the first lines of text.',
      inputSchema: { maxLines: z.number().int().min(1).max(200).default(20).describe('How many lines to return') },
      annotations: { readOnlyHint: true }
    },
    async ({ maxLines }) => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return { content: [{ type: 'text', text: JSON.stringify({ open: false }) }] };
      const doc = editor.document;
      const lines: string[] = [];
      for (let i = 0; i < Math.min(doc.lineCount, maxLines); i++) lines.push(doc.lineAt(i).text);
      const result = {
        open: true,
        uri: doc.uri.toString(),
        fsPath: doc.uri.fsPath,
        scheme: doc.uri.scheme,
        languageId: doc.languageId,
        isDirty: doc.isDirty,
        lineCount: doc.lineCount,
        selection: { start: editor.selection.start.line + 1, end: editor.selection.end.line + 1 },
        workspaceFolder: vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath ?? null,
        head: lines
      };
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    }
  );

  server.registerTool(
    'acadus_spike_confirm_action',
    {
      title: 'Ask the user, then act',
      description: 'Asks the user to confirm an action in a VS Code modal dialog. Returns whether the user allowed it. Stands in for tools that run code or reach the network.',
      inputSchema: { action: z.string().min(1).describe('What the agent wants to do'), details: z.string().optional() }
    },
    async ({ action, details }, extra) => {
      const answered = hooks.autoAnswer?.();
      let allowed: boolean;
      if (answered !== undefined) {
        allowed = answered === 'allow';
      } else {
        // A modal blocks the window until it is answered; there is no API to close it from code. A tool call that the
        // client cancels (extra.signal) therefore leaves the dialog on screen until the user answers.
        extra.signal.addEventListener('abort', () => hooks.log(`confirm "${action}": client cancelled the call; dialog stays until answered`));
        const choice = await vscode.window.showWarningMessage(`Acadus: ${action}`, { modal: true, detail: details }, 'Allow');
        allowed = choice === 'Allow';
      }
      hooks.log(`confirm "${action}" -> ${allowed ? 'allowed' : 'denied'}${extra.signal.aborted ? ' (but the call was cancelled, so nothing runs)' : ''}`);
      // The user may answer after the client gave up: an allowed action must not run for a call nobody waits for.
      if (extra.signal.aborted) return { isError: true, content: [{ type: 'text', text: 'The call was cancelled before the user answered.' }] };
      if (!allowed) return { isError: true, content: [{ type: 'text', text: `The user declined: ${action}.` }] };
      return { content: [{ type: 'text', text: `The user allowed: ${action}. Done.` }] };
    }
  );

  server.registerTool(
    'acadus_spike_slow',
    {
      title: 'Slow operation',
      description: 'Runs for the given seconds and reports progress, to check long calls, progress notifications and cancellation.',
      inputSchema: { seconds: z.number().int().min(1).max(600).default(3) }
    },
    async ({ seconds }, extra) => {
      for (let i = 1; i <= seconds; i++) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        if (extra.signal.aborted) {
          hooks.log(`slow: cancelled after ${i} s`);
          return { isError: true, content: [{ type: 'text', text: 'cancelled' }] };
        }
        const token = extra._meta?.progressToken;
        if (token !== undefined) await extra.sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress: i, total: seconds, message: `step ${i}` } });
      }
      return { content: [{ type: 'text', text: `finished after ${seconds} s` }] };
    }
  );
}
