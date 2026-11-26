import '@vscode/codicons/dist/codicon.css';
import '../shared/elements';
import './review.css';
import { render } from 'preact';
import { onHostMessage, vscodeApi } from '../shared/host';
import { ReviewApp } from './ReviewApp';
import type { ReviewHostMessage, ReviewWebviewMessage } from './protocol';

const root = document.getElementById('root');
if (root) {
  const api = vscodeApi();
  render(
    <ReviewApp
      post={(message: ReviewWebviewMessage) => api.postMessage(message)}
      listen={(listener) => onHostMessage<ReviewHostMessage>(listener)}
    />,
    root,
  );
}
