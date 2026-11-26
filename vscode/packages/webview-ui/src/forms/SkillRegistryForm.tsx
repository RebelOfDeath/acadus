import { useMemo, useState } from 'preact/hooks';
import { Button } from '../kit/components/Button';
import { Icon } from '../kit/components/Icon';
import { TextField } from '../kit/components/TextField';
import { useClient, useHostListener } from '../kit/host';
import type { FormsProtocol } from './protocol';
import type { SkillRegistryData, SkillView } from './types';
import { FormShell } from './widgets';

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
  onClose: () => void;
}

export function SkillRegistryForm({ data, onClose }: Props) {
  const client = useClient<FormsProtocol>();
  const [skills, setSkills] = useState<SkillView[] | undefined>(data.skills);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | undefined>(data.skills?.[0]?.id);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | undefined>();

  const fail = (error: unknown): void =>
    setFailure(error instanceof Error ? error.message : String(error));

  // The panel became visible again: read the install state from disk anew (SUP-30).
  useHostListener<FormsProtocol, 'refresh'>('refresh', () => {
    client
      .request('listSkills')
      .then((next) => setSkills(next))
      .catch(fail);
  });

  const visible = useMemo(() => filterSkills(skills ?? [], query), [skills, query]);
  // The previous selection stays across reloads; with none left the first entry is selected.
  const current = visible.find((skill) => skill.id === selected) ?? visible[0];

  const toggle = (skill: SkillView): void => {
    setBusy(true);
    setFailure(undefined);
    client
      .request(skill.installed ? 'uninstallSkill' : 'installSkill', { id: skill.id })
      .then((next) => setSkills(next))
      .catch(fail)
      .finally(() => setBusy(false));
  };

  if (skills === undefined) {
    return (
      <FormShell title="Skill Registry" actions={<Button onClick={onClose}>Close</Button>}>
        <p class="muted">Open a project to browse the Skill Registry.</p>
      </FormShell>
    );
  }

  return (
    <FormShell
      title="Skill Registry"
      subtitle="Curated skills for Claude Code. Adding one copies it into .claude/skills of this project."
      width="wide"
      actions={<Button onClick={onClose}>Close</Button>}
    >
      {failure && (
        <p class="field-error" role="alert">
          {failure}
        </p>
      )}
      <div class="registry">
        <div class="registry-list">
          <TextField label="Search skills" placeholder="Search" value={query} onInput={setQuery} />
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
                      <Icon name="check" /> installed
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
                        void client.request('openSkillSource', { id: current.id });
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
                <Button disabled={busy} onClick={() => toggle(current)}>
                  {current.installed ? 'Remove from Project' : 'Add to Project'}
                </Button>
                <Button
                  secondary
                  disabled={current.sourceUrl === null}
                  onClick={() => void client.request('openSkillSource', { id: current.id })}
                >
                  View Source
                </Button>
              </div>
            </>
          ) : (
            <>
              <div class="detail-actions">
                <Button disabled>Add to Project</Button>
                <Button secondary disabled>
                  View Source
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </FormShell>
  );
}
