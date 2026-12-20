---
title: Ideas
order: 8
description: Keep ideas next to the papers that support them, and link them to the runs that test them.
section: Use
---

# Ideas

A research idea usually starts as a question, a hypothesis or an assumption. The ideas feature of `acadus-kb` stores these next to your papers and connects them to the experiments that test them.

## Turn it on

Inside a knowledge base folder:

```
acadus-kb extensions enable ideation
```

## What an idea holds

- A short title and a statement, such as "Calibrated confidence helps users decide when to trust the model."
- A type: question, idea, hypothesis, assumption or decision.
- A status: draft, active, tested, revised or abandoned.
- Links to the claims and papers that support or contest it, each with a quote.
- Versions. When you change the statement, the idea moves to a new version and the old one is kept. A run can then say exactly which version it tested.

You can talk an idea through in a conversation in the web interface. The questions and hypotheses in it come back as suggestions that you accept or drop. Nothing becomes an idea until you accept it.

## From an idea to a result

1. **Plan.** Choose an idea and ask for a plan. An agent drafts a short plan file in `.acadus/plans/`. You edit it and approve it.
2. **Build.** An agent writes the code on its own git branch in a separate folder. Acadus checks the result against the plan. You review the changes and merge them yourself.
3. **Run.** Run the experiment ([Experiments](experiments.md)).
4. **Record.** Record a result. You write what the runs showed, and Acadus attaches the runs with their fingerprints.
5. **Decide.** The result proposes a status change for the idea. You decide whether the idea now counts as tested.

In an editor, this lives in the knowledge base tab and in the commands for planning, implementing and recording results. The idea's trajectory view lists the papers, versions, plan, code, runs and results in order.

## Next

- [Experiments](experiments.md)
- [AI agents](ai-agents.md)

Full reference: [agent docs](../agents/index.md)
