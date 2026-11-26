import { useEffect, useMemo, useState } from 'preact/hooks';
import { DeclareArtifactForm } from './DeclareArtifactForm';
import { ExplainFreshnessForm } from './ExplainFreshnessForm';
import { FeedbackForm } from './FeedbackForm';
import { InitializeForm } from './InitializeForm';
import type { FormHostMessage, FormWebviewMessage } from './protocol';
import { RecordResultForm } from './RecordResultForm';
import { RegisterProducerForm } from './RegisterProducerForm';
import { createRpc } from './rpc';
import { SkillRegistryForm } from './SkillRegistryForm';
import type { FormInit } from './types';

export interface FormsAppProps {
  post: (message: FormWebviewMessage) => void;
  listen: (listener: (message: FormHostMessage) => void) => () => void;
}

/** One webview page for every form: the extension says which form to show in its `init` message. */
export function FormsApp({ post, listen }: FormsAppProps) {
  const [init, setInit] = useState<FormInit | undefined>();
  const [refreshSignal, setRefreshSignal] = useState(0);
  const rpc = useMemo(() => createRpc(post), [post]);

  useEffect(
    () =>
      listen((message) => {
        if (message.type === 'init') setInit(message.init);
        else if (message.type === 'event') setRefreshSignal((n) => n + 1);
        else rpc.handle(message);
      }),
    [listen, rpc],
  );
  useEffect(() => {
    post({ type: 'ready' });
  }, [post]);

  // Escape closes a form, like a dialog. Controls that use Escape themselves stop it first.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) post({ type: 'cancel' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [post]);

  if (!init) {
    return (
      <div class="form-loading" role="status">
        Loading
      </div>
    );
  }
  const cancel = (): void => post({ type: 'cancel' });
  const submit = (values: unknown): void => post({ type: 'submit', values });

  switch (init.kind) {
    case 'initialize':
      return <InitializeForm data={init.data} rpc={rpc} onSubmit={submit} onCancel={cancel} />;
    case 'registerProducer':
      return <RegisterProducerForm data={init.data} onSubmit={submit} onCancel={cancel} />;
    case 'declareArtifact':
      return <DeclareArtifactForm data={init.data} onSubmit={submit} onCancel={cancel} />;
    case 'explainFreshness':
      return <ExplainFreshnessForm data={init.data} rpc={rpc} onCancel={cancel} />;
    case 'skillRegistry':
      return (
        <SkillRegistryForm
          data={init.data}
          rpc={rpc}
          refreshSignal={refreshSignal}
          onClose={cancel}
        />
      );
    case 'recordResult':
      return <RecordResultForm data={init.data} onSubmit={submit} onCancel={cancel} />;
    case 'feedback':
      return <FeedbackForm data={init.data} onSubmit={submit} onCancel={cancel} />;
  }
}
