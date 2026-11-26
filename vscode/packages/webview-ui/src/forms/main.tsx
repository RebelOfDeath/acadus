import '@vscode/codicons/dist/codicon.css';
import '../shared/elements';
import './forms.css';
import { render } from 'preact';
import { onHostMessage, vscodeApi } from '../shared/host';
import { FormsApp } from './FormsApp';
import type { FormHostMessage, FormWebviewMessage } from './protocol';

const root = document.getElementById('root');
if (root) {
  const api = vscodeApi();
  render(
    <FormsApp
      post={(message: FormWebviewMessage) => api.postMessage(message)}
      listen={(listener) => onHostMessage<FormHostMessage>(listener)}
    />,
    root,
  );
}
