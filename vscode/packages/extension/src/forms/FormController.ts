import type {
  ExplainFreshnessData,
  FormInit,
  FormsProtocol,
  InitializePreviewReply,
  InitializeValues,
  SkillView,
} from '@acadus/webview-ui/forms';
import type {
  NotificationHandlers,
  RequestHandlers,
  WithCommon,
} from '@acadus/webview-ui/protocol';
import type { WebviewLike } from '../views/messaging';
import { RequestError } from '../views/messaging';
import { ViewController, type ControllerEnvironment } from '../views/ViewController';

/** What a form may ask the extension for. A form asks only for what it needs; the rest is refused. */
export interface FormHandlers {
  /** Initialize: the preview for these options. */
  preview?: (values: unknown) => Promise<InitializePreviewReply> | InitializePreviewReply;
  /** Explain Freshness: build the view again. */
  refresh?: () => Promise<ExplainFreshnessData>;
  regenerate?: () => Promise<unknown>;
  listSkills?: () => Promise<SkillView[] | undefined>;
  installSkill?: (id: string) => Promise<SkillView[] | undefined>;
  uninstallSkill?: (id: string) => Promise<SkillView[] | undefined>;
  openSkillSource?: (id: string) => Promise<unknown>;
}

export interface FormControllerOptions {
  handlers?: FormHandlers;
  /** Called once: with the submitted values, or `undefined` for cancel. */
  onFinish: (values: unknown) => void;
}

function refused(name: string): never {
  throw new RequestError(`This form does not ask for ${name}.`, 'unsupported');
}

function skillId(params: { id?: unknown } | undefined): string {
  if (typeof params?.id !== 'string')
    throw new RequestError('A skill id is missing.', 'bad-request');
  return params.id;
}

/**
 * The host side of one form webview over the shared protocol. The page answers `ready` with the form it should
 * show; `submit` and `cancel` end it, once. No editor API, so tests drive it with a fake webview.
 */
export class FormController extends ViewController<FormsProtocol> {
  private finished = false;

  constructor(
    webview: WebviewLike,
    env: ControllerEnvironment,
    private readonly init: FormInit,
    private readonly options: FormControllerOptions,
  ) {
    super(webview, env);
  }

  get isFinished(): boolean {
    return this.finished;
  }

  protected requests(): Omit<RequestHandlers<WithCommon<FormsProtocol>>, 'command'> {
    const handlers = this.options.handlers ?? {};
    return {
      preview: async (values: InitializeValues) =>
        handlers.preview ? await handlers.preview(values) : refused('preview'),
      refresh: async () => (handlers.refresh ? await handlers.refresh() : refused('refresh')),
      regenerate: async () => {
        if (!handlers.regenerate) refused('regenerate');
        await handlers.regenerate();
      },
      listSkills: async () =>
        handlers.listSkills ? await handlers.listSkills() : refused('listSkills'),
      installSkill: async (params) =>
        handlers.installSkill
          ? await handlers.installSkill(skillId(params))
          : refused('installSkill'),
      uninstallSkill: async (params) =>
        handlers.uninstallSkill
          ? await handlers.uninstallSkill(skillId(params))
          : refused('uninstallSkill'),
      openSkillSource: async (params) => {
        if (!handlers.openSkillSource) refused('openSkillSource');
        await handlers.openSkillSource(skillId(params));
      },
    };
  }

  protected override notifications(): NotificationHandlers<WithCommon<FormsProtocol>> {
    return {
      submit: (payload) => this.finish(payload?.values),
      cancel: () => this.finish(undefined),
    };
  }

  protected async push(): Promise<void> {
    await this.endpoint.emit('init', this.init);
  }

  /** The panel became visible again. Forms that show state of the disk read it anew. */
  refreshView(): void {
    if (!this.finished && this.endpoint) void this.endpoint.emit('refresh');
  }

  cancel(): void {
    this.finish(undefined);
  }

  private finish(values: unknown): void {
    if (this.finished) return;
    this.finished = true;
    this.options.onFinish(values);
  }
}
