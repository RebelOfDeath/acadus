import type { WithCommon } from '../protocol';
import type {
  ExplainFreshnessData,
  FormInit,
  InitializePreviewReply,
  InitializeValues,
  SkillView,
} from './types';

/**
 * The messages of the forms webview, on the shared protocol of `../protocol`. One page shows every form: the
 * host answers `ready` with the `init` event that says which. A form ends with `submit` or `cancel`. The
 * requests are the few things a form asks of the extension; a form that does not use one never sends it.
 */
export type FormsProtocol = WithCommon<{
  requests: {
    /** Initialize: what the scaffold would do with these options, sorted against the folder (SUP-02). */
    preview: { params: InitializeValues; result: InitializePreviewReply };
    /** Explain Freshness: build the view again. */
    refresh: { params: void; result: ExplainFreshnessData };
    /** Explain Freshness: regenerate the producer (offered for fingerprints that cannot be trusted). */
    regenerate: { params: void; result: void };
    /** Skill registry: read the install state from disk. */
    listSkills: { params: void; result: SkillView[] | undefined };
    installSkill: { params: { id: string }; result: SkillView[] | undefined };
    uninstallSkill: { params: { id: string }; result: SkillView[] | undefined };
    openSkillSource: { params: { id: string }; result: void };
  };
  events: {
    init: FormInit;
    /** The panel became visible again: forms that show state of the disk read it anew. */
    refresh: void;
  };
  notifications: {
    submit: { values: unknown };
    cancel: void;
  };
}>;

export type * from './types';
