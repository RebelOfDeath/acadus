import * as vscode from 'vscode';
import {
  type LanguageModelInfo,
  LanguageModelError,
  type LanguageModelPort,
  type LanguageModelRequest,
} from './LanguageModelPort';

function describe(model: vscode.LanguageModelChat): LanguageModelInfo {
  return { id: model.id, name: model.name, vendor: model.vendor, family: model.family };
}

/** Map an editor error to the failure the engine reports. */
export function toLanguageModelError(error: unknown): LanguageModelError {
  if (error instanceof LanguageModelError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof vscode.LanguageModelError) {
    switch (error.code) {
      case vscode.LanguageModelError.NoPermissions.name:
        return new LanguageModelError('consent-denied', message);
      case vscode.LanguageModelError.Blocked.name:
        return new LanguageModelError('blocked', message);
      case vscode.LanguageModelError.NotFound.name:
        return new LanguageModelError('no-model', message);
    }
  }
  if (/quota|rate limit|too many requests|usage limit/i.test(message)) {
    return new LanguageModelError('quota', message);
  }
  return new LanguageModelError('other', message);
}

async function pickModel(wanted: string | null): Promise<vscode.LanguageModelChat> {
  if (wanted === null) {
    const [first] = await vscode.lm.selectChatModels();
    if (!first) throw new LanguageModelError('no-model', 'no model is available');
    return first;
  }
  const byId = await vscode.lm.selectChatModels({ id: wanted });
  const byFamily = byId.length > 0 ? byId : await vscode.lm.selectChatModels({ family: wanted });
  const [model] = byFamily;
  if (!model) throw new LanguageModelError('no-model', `nothing matches "${wanted}"`);
  return model;
}

/** {@link LanguageModelPort} over `vscode.lm`. No logic beyond selecting a model and mapping errors. */
export function createVscodeLanguageModelPort(): LanguageModelPort {
  return {
    async list() {
      return (await vscode.lm.selectChatModels()).map(describe);
    },
    onDidChangeModels: (listener, thisArgs, disposables) =>
      vscode.lm.onDidChangeChatModels(
        () => listener.call(thisArgs, undefined),
        undefined,
        disposables,
      ),
    async *send(request: LanguageModelRequest) {
      try {
        const model = await pickModel(request.model);
        const messages = request.messages.map((m) =>
          m.role === 'user'
            ? vscode.LanguageModelChatMessage.User(m.text)
            : vscode.LanguageModelChatMessage.Assistant(m.text),
        );
        const cts = new vscode.CancellationTokenSource();
        const link = request.token.onCancellationRequested(() => cts.cancel());
        try {
          const response = await model.sendRequest(
            messages,
            { justification: request.justification },
            cts.token,
          );
          for await (const chunk of response.text) yield chunk;
        } finally {
          link.dispose();
          cts.dispose();
        }
      } catch (error) {
        if (request.token.isCancellationRequested) return;
        throw toLanguageModelError(error);
      }
    },
  };
}
