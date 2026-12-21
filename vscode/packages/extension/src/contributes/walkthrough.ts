export interface WalkthroughStep {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** File under `media/walkthrough/`. */
  readonly markdown: string;
  readonly completionEvents: readonly string[];
}

export const WALKTHROUGH_ID = 'acadus.getStarted';

/**
 * The Get Started walkthrough: setup steps from the plugin's first-run wizard and the Get Started
 * checklist (parity items XC-53, XC-55, XC-56, SUP-33, ACT-102). Steps complete when their command runs or a
 * context key turns true. The Overleaf and knowledge base steps complete when the connection or the knowledge
 * base exists, not when the command runs. The walkthrough opens only when the user asks for it (ACT-102).
 */
export const WALKTHROUGH_STEPS: readonly WalkthroughStep[] = [
  {
    id: 'acadus.step.initialize',
    title: 'Initialize the project',
    description:
      'Create the `.acadus` folder, the manuscript folder and an example producer in this folder.\n[Initialize Research Project](command:acadus.initializeProject)',
    markdown: 'media/walkthrough/initialize.md',
    completionEvents: ['onContext:acadus.hasManifest'],
  },
  {
    id: 'acadus.step.settings',
    title: 'Review your settings',
    description:
      'Check the LaTeX engine, the AI rewrite backend and the runner. Used the Acadus plugin for PyCharm? Import the settings you had there.\n[Open Acadus Settings](command:acadus.openSettings)\n[Import Settings from PyCharm](command:acadus.importPyCharmSettings)',
    markdown: 'media/walkthrough/settings.md',
    completionEvents: ['onCommand:acadus.openSettings', 'onCommand:acadus.importPyCharmSettings'],
  },
  {
    id: 'acadus.step.ai',
    title: 'Choose the AI backend and its key',
    description:
      'Pick the backend that proposes rewritten sentences, then store its API key and test the connection. Optional: with the backend `none` values still update.\n[Open AI Rewrite Settings](command:workbench.action.openSettings?%5B%22acadus.ai.backend%22%5D)\n[Set AI Rewrite API Key](command:acadus.setApiKey)\n[Test AI Rewrite Connection](command:acadus.rewrite.testConnection)',
    markdown: 'media/walkthrough/ai.md',
    completionEvents: ['onCommand:acadus.setApiKey', 'onCommand:acadus.rewrite.testConnection'],
  },
  {
    id: 'acadus.step.toolchain',
    title: 'Check your LaTeX toolchain',
    description:
      'Acadus compiles the manuscript with latexmk. Check that it is installed, or open the install page for your system.\n[Validate LaTeX Toolchain](command:acadus.latex.validateToolchain)',
    markdown: 'media/walkthrough/toolchain.md',
    completionEvents: ['onCommand:acadus.latex.validateToolchain'],
  },
  {
    id: 'acadus.step.producer',
    title: 'Register a producer',
    description:
      'A producer is a script that writes a figure or a number. Pick a script (Python, R, Julia, MATLAB or Octave, Stata) and declare what it writes.\n[Register as Producer](command:acadus.registerProducer)',
    markdown: 'media/walkthrough/producer.md',
    completionEvents: ['onCommand:acadus.registerProducer'],
  },
  {
    id: 'acadus.step.bind',
    title: 'Bind a value in the manuscript',
    description:
      'Put `\\acadusvalue{id}` where a number belongs, or bind a figure with a `% acadus:figure id=...` comment above `\\includegraphics`.',
    markdown: 'media/walkthrough/bind.md',
    completionEvents: ['onCommand:acadus.bindFigure'],
  },
  {
    id: 'acadus.step.regenerate',
    title: 'Regenerate and review',
    description:
      'Run the stale producers. Acadus proposes the changed sentences and you approve each one.\n[Regenerate All Stale Artifacts](command:acadus.regenerateAllStale)',
    markdown: 'media/walkthrough/regenerate.md',
    completionEvents: ['onCommand:acadus.regenerateAllStale'],
  },
  {
    id: 'acadus.step.compile',
    title: 'Compile the PDF',
    description:
      'Compile the manuscript and open the preview next to the source.\n[Compile Manuscript](command:acadus.compile)',
    markdown: 'media/walkthrough/compile.md',
    completionEvents: ['onCommand:acadus.compile'],
  },
  {
    id: 'acadus.step.overleaf',
    title: 'Connect Overleaf (optional)',
    description:
      'Sync the manuscript with an Overleaf project. The command asks for its git URL and your Overleaf git token.\n[Connect to Overleaf](command:acadus.connectOverleaf)',
    markdown: 'media/walkthrough/overleaf.md',
    completionEvents: ['onContext:acadus.overleafConnected'],
  },
  {
    id: 'acadus.step.knowledgeBase',
    title: 'Start a literature knowledge base (optional)',
    description:
      'Collect the papers behind the manuscript in an acadus-kb knowledge base.\n[Set Up Literature Knowledge Base](command:acadus.knowledgeBase.setUp)',
    markdown: 'media/walkthrough/knowledge-base.md',
    completionEvents: ['onContext:acadus.kbPresent'],
  },
];
