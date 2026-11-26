import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import { Codicon } from '../shared/Codicon';
import type { FormRpc } from './rpc';
import type { SkillRegistryData, SkillView } from './types';
import { FormShell, valueOf } from './widgets';

/** Skills whose name or summary contains the query, ignoring case (SkillRegistryPanel.reload). */
export function filterSkills(skills: readonly SkillView[], query: string): SkillView[] {
  const needle = query.trim().toLowerCase();
  return skills.filter(
    (skill) =>
      needle === '' ||
      skill.displayName.toLowerCase().includes(needle) ||
      skill.summary.toLowerCase().includes(needle),
  );
}

interface Props {
  data: SkillRegistryData;
  rpc: FormRpc;
  /** Raised when the panel becomes visible again, to read the install state from disk anew. */
  refreshSignal: number;
  onClose: () => void;
}

export function SkillRegistryForm({ data, rpc, refreshSignal, onClose }: Props) {
  const [skills, setSkills] = useState<SkillView[] | undefined>(data.skills);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | undefined>(data.skills?.[0]?.id);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | undefined>();

  const reload = useCallback((): void => {
    rpc
      .request<SkillView[] | undefined>('list')
      .then((next) => setSkills(next))
      .catch((error: unknown) =>
        setFailure(error instanceof Error ? error.message : String(error)),
      );
  }, [rpc]);

  useEffect(() => {
    if (refreshSignal > 0) reload();
  }, [refreshSignal, reload]);

  const visible = useMemo(() => filterSkills(skills ?? [], query), [skills, query]);
  // The previous selection stays across reloads; with none left the first entry is selected.
  const current = visible.find((skill) => skill.id === selected) ?? visible[0];

  const toggle = (skill: SkillView): void => {
    setBusy(true);
    setFailure(undefined);
    rpc
      .request<SkillView[] | undefined>(skill.installed ? 'uninstall' : 'install', skill.id)
      .then((next) => setSkills(next))
      .catch((error: unknown) => setFailure(error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(false));
  };

  if (skills === undefined) {
    return (
      <FormShell
        title="Skill Registry"
        actions={<vscode-button onClick={onClose}>Close</vscode-button>}
      >
        <p class="muted">Open a project to browse the Skill Registry.</p>
      </FormShell>
    );
  }

  return (
    <FormShell
      title="Skill Registry"
      subtitle="Curated skills for Claude Code. Adding one copies it into .claude/skills of this project."
      width="wide"
      actions={<vscode-button onClick={onClose}>Close</vscode-button>}
    >
      {failure && (
        <p class="field-error" role="alert">
          {failure}
        </p>
      )}
      <div class="registry">
        <div class="registry-list">
          <vscode-textfield
            class="registry-search"
            aria-label="Search skills"
            placeholder="Search"
            value={query}
            onInput={(event: Event) => setQuery(valueOf(event))}
          >
            <span slot="content-before" class="search-icon">
              <Codicon name="search" />
            </span>
          </vscode-textfield>
          <ul role="listbox" aria-label="Skills">
            {visible.map((skill) => (
              <li key={skill.id} role="option" aria-selected={skill.id === current?.id}>
                <button
                  type="button"
                  class={`skill-item${skill.id === current?.id ? ' selected' : ''}${skill.installed ? ' installed' : ''}`}
                  onClick={() => setSelected(skill.id)}
                >
                  <span class="skill-name">{skill.displayName}</span>
                  {skill.installed && (
                    <span class="skill-installed">
                      <Codicon name="check" /> installed
                    </span>
                  )}
                </button>
              </li>
            ))}
            {visible.length === 0 && <li class="muted empty">No skills match.</li>}
          </ul>
        </div>
        <div class="registry-detail" aria-live="polite">
          {current ? (
            <>
              <h2>{current.displayName}</h2>
              <p>{current.summary}</p>
              <p class="attribution">
                {current.sourceUrl ? (
                  <>
                    Adapted with attribution from{' '}
                    <a
                      href={current.sourceUrl}
                      onClick={(e) => {
                        e.preventDefault();
                        void rpc.request('openSource', current.id);
                      }}
                    >
                      {current.sourceName}
                    </a>
                    , licensed under {current.license}.
                  </>
                ) : (
                  'Authored by the Acadus team.'
                )}
              </p>
              <p class="status-line">
                {current.installed ? (
                  <>
                    Installed at <code>.claude/skills/{current.id}/SKILL.md</code>.
                  </>
                ) : (
                  'Not installed in this project yet.'
                )}
              </p>
              <div class="detail-actions">
                <vscode-button disabled={busy} onClick={() => toggle(current)}>
                  {current.installed ? 'Remove from Project' : 'Add to Project'}
                </vscode-button>
                <vscode-button
                  secondary
                  disabled={current.sourceUrl === null}
                  onClick={() => void rpc.request('openSource', current.id)}
                >
                  View Source
                </vscode-button>
              </div>
            </>
          ) : (
            <>
              <div class="detail-actions">
                <vscode-button disabled>Add to Project</vscode-button>
                <vscode-button secondary disabled>
                  View Source
                </vscode-button>
              </div>
            </>
          )}
        </div>
      </div>
    </FormShell>
  );
}
