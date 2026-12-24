import * as vscode from 'vscode';
import type {
  DeclareArtifactData,
  DeclareArtifactValues,
  ExplainFreshnessData,
  FeedbackData,
  FeedbackValues,
  FormInit,
  InitializeData,
  InitializePreviewReply,
  InitializeValues,
  RecordResultData,
  RecordResultValues,
  RegisterProducerData,
  RegisterProducerValues,
  SkillView,
  TemplateInfo,
} from '@acadus/webview-ui/forms';
import type { FormHandlers } from './FormController';
import type { PanelLog } from '../review/panelEnvironment';
import { FormPanel } from './FormPanel';
import type { InitializePreviewSource, OpenExternal, SkillRegistryPort } from './ports';
import { initializePreviewReply } from './preview';
import { DEFAULT_TEMPLATES } from './templates';
import {
  parseDeclareArtifactValues,
  parseFeedbackValues,
  parseInitializeValues,
  parseRecordResultValues,
  parseRegisterProducerValues,
} from './values';

/** The part of the extension context that the forms use. */
export interface FormsContext {
  extensionUri: vscode.Uri;
  subscriptions: { dispose(): unknown }[];
  /** Where the panels log. The shell passes its `Acadus` channel. */
  log?: PanelLog;
}

/** The webview forms. Each opens a panel and resolves with the values, or `undefined` when cancelled or closed. */
export interface FormsService {
  /** Initialize Research Project (SUP-01, SUP-02). */
  initialize(args: {
    preview: InitializePreviewSource;
    templates?: readonly TemplateInfo[];
    initial?: InitializeData['initial'];
    /** The manuscript that is already in the folder. */
    found?: InitializeData['found'];
    folderName?: string;
  }): Promise<InitializeValues | undefined>;
  /** Register Script as Producer (PRV-17). With no candidates the caller shows its own message instead. */
  registerProducer(data: RegisterProducerData): Promise<RegisterProducerValues | undefined>;
  /** Declare Artifact. */
  declareArtifact(data: DeclareArtifactData): Promise<DeclareArtifactValues | undefined>;
  /** Explain Freshness (PRV-33). `refresh` rebuilds the content when the user presses Refresh. Resolves when closed. */
  explainFreshness(args: {
    content: ExplainFreshnessData;
    refresh?: () => Promise<ExplainFreshnessData>;
    /** Runs when the user presses Regenerate (shown when `content.offerRegenerate`); the view refreshes after it. */
    regenerate?: () => Promise<unknown>;
  }): Promise<void>;
  /** The skill registry (SUP-30). Without a registry (no open project) it says so. Resolves when closed. */
  skillRegistry(args: {
    registry: SkillRegistryPort | undefined;
    openExternal?: OpenExternal;
  }): Promise<void>;
  /** Record Result (IDX-22). */
  recordResult(data: RecordResultData): Promise<RecordResultValues | undefined>;
  /** Feedback (IMP-17). */
  feedback(data: FeedbackData): Promise<FeedbackValues | undefined>;
  /** Every open form, for tests. */
  readonly open: readonly FormPanel[];
}

export function registerForms(context: FormsContext): FormsService {
  const panels: FormPanel[] = [];

  const open = async (init: FormInit, handlers?: FormHandlers): Promise<unknown> => {
    const panel = new FormPanel(init, {
      extensionUri: context.extensionUri,
      ...(context.log ? { log: context.log } : {}),
      ...(handlers ? { handlers } : {}),
    });
    panels.push(panel);
    try {
      return await panel.result;
    } finally {
      const at = panels.indexOf(panel);
      if (at >= 0) panels.splice(at, 1);
    }
  };

  context.subscriptions.push({
    dispose: () => {
      for (const panel of [...panels]) panel.dispose();
    },
  });

  return {
    get open() {
      return panels;
    },

    async initialize({ preview, templates, initial, found, folderName }) {
      const list = templates && templates.length > 0 ? templates : DEFAULT_TEMPLATES;
      const data: InitializeData = {
        templates: [...list],
        ...(initial ? { initial } : {}),
        ...(found ? { found } : {}),
        ...(folderName ? { folderName } : {}),
      };
      const raw = await open(
        { kind: 'initialize', title: 'Initialize Research Project', data },
        {
          preview: (args): Promise<InitializePreviewReply> =>
            initializePreviewReply(preview, args, list),
        },
      );
      return raw === undefined
        ? undefined
        : parseInitializeValues(
            raw,
            list.map((t) => t.id),
          );
    },

    async registerProducer(data) {
      const raw = await open({
        kind: 'registerProducer',
        title: 'Register Script as Producer',
        data,
      });
      return raw === undefined ? undefined : parseRegisterProducerValues(raw);
    },

    async declareArtifact(data) {
      const raw = await open({ kind: 'declareArtifact', title: 'Declare Artifact', data });
      return raw === undefined ? undefined : parseDeclareArtifactValues(raw);
    },

    async explainFreshness({ content, refresh, regenerate }) {
      await open(
        { kind: 'explainFreshness', title: `Freshness for '${content.producerId}'`, data: content },
        {
          ...(refresh ? { refresh: () => refresh() } : {}),
          ...(regenerate ? { regenerate: () => Promise.resolve(regenerate()) } : {}),
        },
      );
    },

    async skillRegistry({ registry, openExternal }) {
      const external: OpenExternal =
        openExternal ?? ((url) => vscode.env.openExternal(vscode.Uri.parse(url)));
      let skills: readonly SkillView[] = registry ? await registry.list() : [];
      const handlers: FormHandlers = registry
        ? {
            listSkills: async () => [...(skills = await registry.list())],
            installSkill: async (id) => {
              if (skills.some((s) => s.id === id)) await registry.install(id);
              return [...(skills = await registry.list())];
            },
            uninstallSkill: async (id) => {
              if (skills.some((s) => s.id === id)) await registry.uninstall(id);
              return [...(skills = await registry.list())];
            },
            openSkillSource: async (id) => {
              // The address comes from the registry's own list, never from the webview.
              const url = skills.find((s) => s.id === id)?.sourceUrl;
              if (url && /^https?:\/\//i.test(url)) await external(url);
            },
          }
        : {};
      await open(
        {
          kind: 'skillRegistry',
          title: 'Skill Registry',
          data: { skills: registry ? [...skills] : undefined },
        },
        handlers,
      );
    },

    async recordResult(data) {
      const raw = await open({
        kind: 'recordResult',
        title: `Record experiment ${data.experimentId} as a result`,
        data,
      });
      return raw === undefined ? undefined : parseRecordResultValues(raw, data.outcomes);
    },

    async feedback(data) {
      const raw = await open({
        kind: 'feedback',
        title: 'Feed what was learned back to the idea',
        data,
      });
      return raw === undefined ? undefined : parseFeedbackValues(raw, data.drafts.length);
    },
  };
}

export { initializePreviewReply };
