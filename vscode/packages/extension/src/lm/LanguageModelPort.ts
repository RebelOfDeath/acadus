import type { CancellationToken, Disposable, Event } from '@acadus/core';

/** A language model the editor offers (a member of `vscode.lm.selectChatModels()`). */
export interface LanguageModelInfo {
  readonly id: string;
  /** Display name, for example `GPT-4o`. */
  readonly name: string;
  readonly vendor: string;
  readonly family: string;
}

/** What went wrong with a request, in the terms the engine reports to the user. */
export type LanguageModelFailure =
  /** The user (or the editor's policy) refused access to the model. */
  | 'consent-denied'
  /** The model is blocked for this extension. */
  | 'blocked'
  /** No model matches the requested id or family, or none is installed. */
  | 'no-model'
  /** A rate or usage limit. */
  | 'quota'
  | 'other';

/** The error a {@link LanguageModelPort} throws. */
export class LanguageModelError extends Error {
  constructor(
    readonly failure: LanguageModelFailure,
    message: string,
  ) {
    super(message);
    this.name = 'LanguageModelError';
  }
}

export interface LanguageModelMessage {
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

export interface LanguageModelRequest {
  /** An id or family from the settings. `null` picks the first available model. */
  readonly model: string | null;
  readonly messages: readonly LanguageModelMessage[];
  /** Shown in the editor's consent prompt: why Acadus asks for the model. */
  readonly justification: string;
  readonly token: CancellationToken;
}

/**
 * The part of `vscode.lm` that the engine uses. The extension implements it over the editor API; unit tests
 * implement it with a script. Nothing in it asks the user for consent beyond what the editor does itself on
 * the first request.
 */
export interface LanguageModelPort {
  /** The models offered now. Never calls a model. */
  list(): Promise<readonly LanguageModelInfo[]>;
  /** Fires when models appear or go away (an account signs in, an extension is installed). */
  readonly onDidChangeModels: Event<void>;
  /**
   * Send a request and stream the reply text. Throws {@link LanguageModelError} (from the call or while the
   * stream is read) for the failures above; ends quietly when `request.token` is cancelled.
   */
  send(request: LanguageModelRequest): AsyncIterable<string>;
}

export type { CancellationToken, Disposable };
