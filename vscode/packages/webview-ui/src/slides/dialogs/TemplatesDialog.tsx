import { useEffect, useState } from 'preact/hooks';
import type { TemplateInfo } from '../protocol';
import type { Store } from '../store';
import { DialogBox } from '../shell/Dialog';

const ORIGINS = [
  ['project', 'In this project'],
  ['personal', 'Yours'],
  ['built-in', 'Included'],
] as const;

export function TemplatesDialog(props: { store: Store; onClose: () => void }) {
  const { store, onClose } = props;
  const [templates, setTemplates] = useState<TemplateInfo[]>();
  const [chosen, setChosen] = useState<string>();
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () =>
    store.client.request('listTemplates', {}).then(setTemplates, (error: Error) => {
      setTemplates([]);
      setProblem(error.message);
    });
  useEffect(() => void load(), []);
  const ask = async (kind: 'addTemplate' | 'saveTemplate') => {
    setBusy(true);
    setProblem('');
    try {
      const added = await store.client.request(kind, {});
      if (added) {
        await load();
        setChosen(added.id);
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
    setBusy(false);
  };
  const apply = async () => {
    if (!chosen) return;
    setBusy(true);
    store.flush();
    const answer = await store
      .settled(() => store.client.request('applyTemplate', { id: chosen }))
      .catch((error: Error) => ({ ok: false as const, stale: false, reason: error.message }));
    setBusy(false);
    if (answer.ok) onClose();
    else setProblem(answer.reason);
  };
  const template = templates?.find((t) => t.id === chosen);
  return (
    <DialogBox
      title="Templates"
      wide
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            class="tz-text-button"
            disabled={busy}
            onClick={() => void ask('addTemplate')}
          >
            Add a template
          </button>
          <button
            type="button"
            class="tz-text-button"
            disabled={busy}
            onClick={() => void ask('saveTemplate')}
          >
            Save this look as a template
          </button>
          <p class={problem ? 'sl-job sl-job--failed' : 'sl-job'} role="status">
            {problem ||
              (template && template.missing.length > 0
                ? `This TeX installation lacks ${template.missing.join(', ')}.`
                : '')}
          </p>
          <button
            type="button"
            class="tz-text-button sl-primary"
            disabled={busy || !chosen || !store.editable}
            onClick={() => void apply()}
          >
            Use template
          </button>
        </>
      }
    >
      <p class="acadus-muted">
        A template changes the look of the deck. Your slides stay as they are.
      </p>
      {!templates ? <p>Loading the templates.</p> : null}
      {templates &&
        ORIGINS.map(([origin, label]) => {
          const list = templates.filter((t) => t.origin === origin);
          return list.length === 0 ? null : (
            <section key={origin}>
              <h3 class="sl-gallery__head">{label}</h3>
              <div class="sl-gallery" role="group" aria-label={label}>
                {list.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    class="sl-card"
                    aria-pressed={chosen === t.id}
                    onClick={() => setChosen(t.id)}
                    onDblClick={() => void apply()}
                  >
                    <span class="sl-card__picture">
                      {t.preview && /^data:image\//.test(t.preview) ? (
                        <img src={t.preview} alt="" draggable={false} />
                      ) : (
                        <span>No preview</span>
                      )}
                    </span>
                    <strong>{t.name}</strong>
                    <span class="acadus-muted">{t.description}</span>
                  </button>
                ))}
              </div>
            </section>
          );
        })}
    </DialogBox>
  );
}
