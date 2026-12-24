import { objList } from '../args';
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
};
