import { useEffect, useState } from 'preact/hooks';
import { EmptyState } from '../kit/components/EmptyState';
import { useClient, useHostListener } from '../kit/host';
import { DeclareArtifactForm } from './DeclareArtifactForm';
import { ExplainFreshnessForm } from './ExplainFreshnessForm';
import { FeedbackForm } from './FeedbackForm';
import { InitializeForm } from './InitializeForm';
import type { FormsProtocol } from './protocol';
import { RecordResultForm } from './RecordResultForm';
import { RegisterProducerForm } from './RegisterProducerForm';
import { SkillRegistryForm } from './SkillRegistryForm';
import type { FormInit } from './types';

/** One webview page for every form: the extension says which form to show in its `init` event. */
export function FormsApp() {
  const client = useClient<FormsProtocol>();
  const [init, setInit] = useState<FormInit | undefined>();
  useHostListener<FormsProtocol, 'init'>('init', setInit);

  // See ReviewApp: the bootstrap's `ready` can arrive before the listener exists, so ask once more.
  useEffect(() => {
    client.notify('ready');
  }, [client]);

  // Escape closes a form, like a dialog. Controls that use Escape themselves stop it first.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) client.notify('cancel');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [client]);

  if (!init) return <EmptyState title="Loading" />;
  const cancel = (): void => client.notify('cancel');
  const submit = (values: unknown): void => client.notify('submit', { values });

  switch (init.kind) {
    case 'initialize':
      return <InitializeForm data={init.data} onSubmit={submit} onCancel={cancel} />;
    case 'registerProducer':
      return <RegisterProducerForm data={init.data} onSubmit={submit} onCancel={cancel} />;
    case 'declareArtifact':
      return <DeclareArtifactForm data={init.data} onSubmit={submit} onCancel={cancel} />;
    case 'explainFreshness':
      return <ExplainFreshnessForm data={init.data} onCancel={cancel} />;
    case 'skillRegistry':
      return <SkillRegistryForm data={init.data} onClose={cancel} />;
    case 'recordResult':
      return <RecordResultForm data={init.data} onSubmit={submit} onCancel={cancel} />;
    case 'feedback':
      return <FeedbackForm data={init.data} onSubmit={submit} onCancel={cancel} />;
  }
}
