import { Button } from '../kit/components/Button';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon } from '../kit/components/Icon';
import { useClient } from '../kit/host';
import type { FormsProtocol } from './protocol';
import type { InitializeData, InitializePreviewReply, InitializeValues } from './types';
import { CheckboxField, FormShell, Section, SelectField, TextField } from './widgets';

export const INITIALIZE_DEFAULTS: InitializeValues = {
  manuscriptRoot: 'paper',
  paperTemplate: 'plain',
  createExampleProducer: false,
  initGit: false,
  appendRequirements: true,
  gitignoreArtifacts: false,
  connectOverleaf: false,
};

/** The choice that keeps the manuscript of the folder. No template has this id. */
const FOUND = '(found)';

interface Props {
  data: InitializeData;
  onSubmit: (values: InitializeValues) => void;
  onCancel: () => void;
}

const GROUPS: { key: 'create' | 'extend' | 'keep'; title: string; mark: string; icon: string }[] = [
  { key: 'create', title: 'Will create', mark: '+', icon: 'add' },
  { key: 'extend', title: 'Will add a section to', mark: '~', icon: 'edit' },
  { key: 'keep', title: 'Already there, left as it is', mark: '=', icon: 'check' },
];

export function InitializeForm({ data, onSubmit, onCancel }: Props) {
  const client = useClient<FormsProtocol>();
  const [values, setValues] = useState<InitializeValues>({
    ...INITIALIZE_DEFAULTS,
    ...(data.found ? { manuscriptRoot: data.found.root } : {}),
    ...data.initial,
  });
  const [useFound, setUseFound] = useState(data.found !== undefined);
  const [preview, setPreview] = useState<InitializePreviewReply | 'loading'>('loading');
  const latest = useRef(0);
  const template = data.templates.find((t) => t.id === values.paperTemplate) ?? data.templates[0];

  const set = <K extends keyof InitializeValues>(key: K, value: InitializeValues[K]): void =>
    setValues((current) => ({ ...current, [key]: value }));

  // The preview follows the options. A request that is overtaken by a newer one is dropped.
  const previewKey = useMemo(
    () =>
      JSON.stringify([
        values.manuscriptRoot,
        values.paperTemplate,
        values.createExampleProducer,
        values.initGit,
        values.appendRequirements,
        values.gitignoreArtifacts,
      ]),
    [
      values.manuscriptRoot,
      values.paperTemplate,
      values.createExampleProducer,
      values.initGit,
      values.appendRequirements,
      values.gitignoreArtifacts,
    ],
  );
  useEffect(() => {
    const ticket = ++latest.current;
    const timer = setTimeout(() => {
      client
        .request('preview', values)
        .then((reply) => {
          if (ticket === latest.current) setPreview(reply);
        })
        .catch(() => {
          if (ticket === latest.current) setPreview(undefined);
        });
    }, 120);
    return () => clearTimeout(timer);
    // `values` is read through the key above, which lists exactly what the preview depends on.
  }, [previewKey, client]);

  const submit = (): void => onSubmit(values);

  // The one question of the form: the manuscript that is here, or a new one from a template.
  const chooseManuscript = (choice: string): void => {
    const existing = choice === FOUND && data.found !== undefined;
    setUseFound(existing);
    setValues((current) => ({
      ...current,
      paperTemplate: existing ? INITIALIZE_DEFAULTS.paperTemplate : choice,
      manuscriptRoot:
        existing && data.found
          ? data.found.root
          : current.manuscriptRoot === data.found?.root
            ? INITIALIZE_DEFAULTS.manuscriptRoot
            : current.manuscriptRoot,
    }));
  };

  return (
    <FormShell
      title="Initialize Research Project"
      subtitle={
        data.folderName ? (
          <>
            Sets up Acadus in <strong>{data.folderName}</strong>. Nothing that exists is
            overwritten.
          </>
        ) : (
          'Sets up Acadus in this folder. Nothing that exists is overwritten.'
        )
      }
      actions={
        <>
          <Button secondary onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={submit}>Initialize</Button>
        </>
      }
    >
      <Section title="Manuscript">
        <SelectField
          id="paper-template"
          label="Start from"
          value={useFound ? FOUND : values.paperTemplate}
          options={[
            ...(data.found
              ? [{ value: FOUND, label: `Use ${data.found.document}, which is already here` }]
              : []),
            ...data.templates.map((t) => ({ value: t.id, label: t.name })),
          ]}
          onValue={chooseManuscript}
        />
        {!useFound && template && (
          <div class="template-card" aria-live="polite">
            <div class="template-name">{template.name}</div>
            <p>{template.description}</p>
            {template.files.length > 0 && (
              <p class="template-files">
                Puts{' '}
                {template.files.map((file, i) => (
                  <>
                    {i > 0 && ', '}
                    <code>{file}</code>
                  </>
                ))}{' '}
                into the manuscript folder.
              </p>
            )}
          </div>
        )}
      </Section>

      <details class="more-options">
        <summary>More options</summary>
        <TextField
          id="manuscript-root"
          label="Manuscript folder"
          value={values.manuscriptRoot}
          placeholder="paper"
          helper="The folder that holds the .tex files. A blank value means paper."
          onValue={(v) => set('manuscriptRoot', v)}
        />
        <CheckboxField
          id="example-producer"
          label="Create example producer script"
          checked={values.createExampleProducer}
          onChecked={(v) => set('createExampleProducer', v)}
        />
        <CheckboxField
          id="init-git"
          label="Initialize git if absent"
          checked={values.initGit}
          onChecked={(v) => set('initGit', v)}
        />
        <CheckboxField
          id="append-requirements"
          label="Add acadus-exp to requirements.txt"
          checked={values.appendRequirements}
          onChecked={(v) => set('appendRequirements', v)}
        />
        <CheckboxField
          id="gitignore-artifacts"
          label="Gitignore results/ and figures/ (not recommended, see help)"
          checked={values.gitignoreArtifacts}
          helper="Committing produced artifacts preserves the provenance commit hash."
          onChecked={(v) => set('gitignoreArtifacts', v)}
        />
        <CheckboxField
          id="connect-overleaf"
          label="Connect to Overleaf"
          checked={values.connectOverleaf}
          helper="Keep the manuscript root in sync with an Overleaf project's git remote."
          onChecked={(v) => set('connectOverleaf', v)}
        />
      </details>

      <Section title="Files that will be created or skipped">
        <div class="preview" data-testid="preview" aria-live="polite">
          {preview === 'loading' && <p class="muted">Working out what will happen</p>}
          {preview === undefined && <p class="muted">Preview unavailable</p>}
          {preview !== 'loading' &&
            preview !== undefined &&
            GROUPS.map(({ key, title, mark, icon }) =>
              preview[key].length === 0 ? null : (
                <div class={`preview-group ${key}`} key={key}>
                  <h3>
                    <Icon name={icon} />
                    {title}
                  </h3>
                  <ul>
                    {preview[key].map((path) => (
                      <li key={path}>
                        <span class="mark" aria-hidden="true">
                          {mark}
                        </span>
                        <code>{path}</code>
                      </li>
                    ))}
                  </ul>
                </div>
              ),
            )}
        </div>
      </Section>
    </FormShell>
  );
}
