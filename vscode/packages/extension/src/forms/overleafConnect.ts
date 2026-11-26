// Connect to Overleaf (OVL-13): two input boxes, one for the project and one for the git token, and what the
// plugin does with the answers (`ConnectOverleafAction`, `OverleafConnectPanel`).
import type { Prompts } from '@acadus/core';

/** The Overleaf pieces the flow needs. C7 implements them (URL rules OVL-01, credentials OVL-02, shadow OVL-04). */
export interface OverleafConnectPort {
  /** The canonical `https://git.overleaf.com/<project id>` form of what the user typed (`OverleafUrlNormalizer.normalize`). */
  normalize(text: string): string;
  /** The token embedded in a pasted authenticated URL, if any (`OverleafUrlNormalizer.embeddedToken`). */
  embeddedToken(text: string): string | undefined;
  /** The default token (OVL-02), used to fill the token box. */
  defaultToken(): Promise<string | undefined>;
  /**
   * Save the connection: the URL into the workspace settings, the token into the secret store for that URL (a
   * blank token deletes the stored one), and the shadow folder into `.gitignore`.
   */
  save(remoteUrl: string, token: string): Promise<void>;
}

export interface OverleafAnswers {
  /** The project text as typed. */
  project: string;
  token: string;
}

export const OVERLEAF_PROJECT_PROMPT =
  'Paste the git URL from the Overleaf project menu (Git), just the project id, or https://git@git.overleaf.com/<project id>. All three work.';
export const OVERLEAF_TOKEN_PROMPT =
  "Overleaf's account-level git token. Stored in the system keychain, never written to a project file.";

/**
 * Ask for the project, then the token (pre-filled with the default token). `undefined` when either box is
 * dismissed. No connection is tested and nothing is saved here.
 */
export async function askOverleafConnection(
  prompts: Pick<Prompts, 'input'>,
  options: { currentUrl?: string; defaultToken?: string } = {},
): Promise<OverleafAnswers | undefined> {
  const project = await prompts.input({
    title: 'Connect to Overleaf (1 of 2): Overleaf project',
    prompt: OVERLEAF_PROJECT_PROMPT,
    placeholder: 'https://git.overleaf.com/<project id>',
    ...(options.currentUrl ? { value: options.currentUrl } : {}),
  });
  if (project === undefined) return undefined;
  const token = await prompts.input({
    title: 'Connect to Overleaf (2 of 2): Git token',
    prompt: OVERLEAF_TOKEN_PROMPT,
    password: true,
    ...(options.defaultToken ? { value: options.defaultToken } : {}),
  });
  if (token === undefined) return undefined;
  return { project, token };
}

export interface ConnectOverleafResult {
  remoteUrl: string;
  tokenStored: boolean;
}

/**
 * The Connect command. A blank project does nothing. The token is what was typed, else the token embedded in
 * a pasted authenticated URL, else (since the box is pre-filled) the default token; a blank token deletes the
 * stored one for the URL.
 */
export async function connectOverleafFlow(
  prompts: Pick<Prompts, 'input'>,
  port: OverleafConnectPort,
  options: { currentUrl?: string } = {},
): Promise<ConnectOverleafResult | undefined> {
  const defaultToken = await port.defaultToken();
  const answers = await askOverleafConnection(prompts, {
    ...(options.currentUrl ? { currentUrl: options.currentUrl } : {}),
    ...(defaultToken ? { defaultToken } : {}),
  });
  if (!answers) return undefined;
  const remoteUrl = port.normalize(answers.project).trim();
  if (remoteUrl === '') return undefined;
  const token = answers.token.trim() || port.embeddedToken(answers.project) || '';
  await port.save(remoteUrl, token);
  return { remoteUrl, tokenStored: token !== '' };
}
