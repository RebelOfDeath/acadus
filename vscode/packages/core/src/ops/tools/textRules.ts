import { objList, str, strList } from '../args';
import { RegenerationOps } from '../RegenerationOps';
import { TextCheckOps } from '../TextCheckOps';
import { type RuleRef, TextRulesOps } from '../TextRulesOps';
import type { ToolHandlers } from '../ToolContext';

/** Handlers of the text rules toolset. Kotlin: `AcadusTextRulesToolset`. */
export const textRulesTools: ToolHandlers = {
  acadus_check_rules: (ctx) => new TextRulesOps(ctx.workspace).check(),

  acadus_accept_rules: async (ctx, args) => {
    const ops = new TextRulesOps(ctx.workspace);
    const rules = await ops.toAccept(objList<RuleRef>(args, 'rules'));
    await ctx.confirm('Acadus: accept text rules', TextRulesOps.acceptQuestion(rules));
    return await ops.accept(rules);
  },

  acadus_check_text: (ctx, args) =>
    ctx.task('Acadus: checking text', (operation) =>
      new TextCheckOps(ctx.workspace).check(str(args, 'file'), operation),
    ),

  acadus_apply_rules: async (ctx, args) => {
    const ops = new TextCheckOps(ctx.workspace);
    const chosen = await ops.toApply(strList(args, 'ids'), strList(args, 'dismissIds'));
    if (chosen.apply.length > 0) {
      await ctx.confirm('Acadus: add text rules', TextCheckOps.applyQuestion(chosen.apply));
    }
    return await ops.apply(chosen);
  },

  acadus_suggest_wording: (ctx, args) =>
    ctx.task('Acadus: suggesting wording', (operation) =>
      new RegenerationOps(ctx.workspace, ctx.session).suggestWording(
        objList<RuleRef>(args, 'rules'),
        operation,
      ),
    ),
};
