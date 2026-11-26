import { bool, optNum, str, strList } from '../args';
import { KnowledgeBaseOps } from '../KnowledgeBaseOps';
import type { ToolHandlers } from '../ToolContext';

/** Handlers of the knowledge base toolset (parity items AGT-49 and KB-40). Kotlin: `AcadusKnowledgeBaseToolset`. */
export const knowledgeBaseTools: ToolHandlers = {
  acadus_kb_status: (ctx) => new KnowledgeBaseOps(ctx.workspace).status(),

  async acadus_kb_create(ctx) {
    await ctx.confirm(
      'Acadus: create a knowledge base',
      'An AI agent wants to create an acadus-kb knowledge base in this project.',
    );
    return ctx.task('Acadus: creating the knowledge base', (operation) =>
      new KnowledgeBaseOps(ctx.workspace).create(operation),
    );
  },

  async acadus_kb_link(ctx, args) {
    const path = str(args, 'path');
    await ctx.confirm(
      'Acadus: link a knowledge base',
      `An AI agent wants to link the knowledge base at ${path} to this project.`,
    );
    return ctx.task('Acadus: linking the knowledge base', (operation) =>
      new KnowledgeBaseOps(ctx.workspace).link(path, operation),
    );
  },

  async acadus_kb_connect_agents(ctx) {
    await ctx.confirm(
      'Acadus: connect agents to the knowledge base',
      "An AI agent wants to register the knowledge base's MCP server with Claude Code for this project.",
    );
    return ctx.task('Acadus: connecting agents', (operation) =>
      new KnowledgeBaseOps(ctx.workspace).connectAgents(operation),
    );
  },

  acadus_kb_open: (ctx, args) =>
    new KnowledgeBaseOps(ctx.workspace).open(
      str(args, 'kind'),
      str(args, 'id'),
      str(args, 'subscription'),
    ),

  async acadus_kb_pull(ctx, args) {
    const name = str(args, 'name');
    await ctx.confirm(
      'Acadus: pull shared knowledge bases',
      'An AI agent wants to fetch the latest snapshot of the shared knowledge bases this project subscribes to.',
    );
    return ctx.task('Acadus: pulling shared knowledge bases', (operation) =>
      new KnowledgeBaseOps(ctx.workspace).pull(name, operation),
    );
  },

  async acadus_kb_contribute(ctx, args) {
    const kind = str(args, 'kind');
    const id = str(args, 'id');
    const upstream = str(args, 'upstream');
    await ctx.confirm(
      'Acadus: contribute to a shared knowledge base',
      `An AI agent wants to contribute the ${kind} '${id}' to the shared knowledge base '${upstream}'.`,
    );
    return ctx.task('Acadus: contributing to a shared knowledge base', (operation) =>
      new KnowledgeBaseOps(ctx.workspace).contribute(
        kind,
        id,
        upstream,
        bool(args, 'teamNotes'),
        operation,
      ),
    );
  },

  acadus_kb_plan_sync: (ctx) =>
    ctx.task('Acadus: planning the knowledge base sync', (operation) =>
      new KnowledgeBaseOps(ctx.workspace).planSync(operation),
    ),

  async acadus_kb_sync(ctx, args) {
    const budget = optNum(args, 'budgetUsd');
    await ctx.confirm(
      'Acadus: sync the knowledge base',
      'An AI agent wants to run an acadus-kb sync, which spends money on model calls.',
    );
    return ctx.task('Acadus: syncing the knowledge base', (operation) =>
      new KnowledgeBaseOps(ctx.workspace).sync(budget, operation),
    );
  },

  acadus_kb_plan_add: (ctx, args) =>
    ctx.task('Acadus: planning the addition', (operation) =>
      new KnowledgeBaseOps(ctx.workspace).planAdd(strList(args, 'items'), operation),
    ),

  async acadus_kb_add(ctx, args) {
    const items = strList(args, 'items');
    const budget = optNum(args, 'budgetUsd');
    await ctx.confirm(
      'Acadus: add papers to the knowledge base',
      `An AI agent wants to add ${items.length} item(s) to the knowledge base, which spends money on model calls.`,
    );
    return ctx.task('Acadus: adding papers', (operation) =>
      new KnowledgeBaseOps(ctx.workspace).add(items, budget, operation),
    );
  },
};
