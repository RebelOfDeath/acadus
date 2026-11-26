import * as vscode from 'vscode';
import { ABOUT_LINKS, aboutContent } from './about';

/** Show About Acadus as a modal message with the three links as buttons (XC-30). */
export async function showAbout(version: string): Promise<void> {
  const content = aboutContent(version);
  const documentation = 'Documentation';
  const issues = 'Issues and Requests';
  const contributing = 'Contributing';
  const choice = await vscode.window.showInformationMessage(
    `${content.title}: ${content.heading}`,
    { modal: true, detail: content.detail },
    documentation,
    issues,
    contributing,
  );
  const url =
    choice === documentation
      ? ABOUT_LINKS.documentation
      : choice === issues
        ? ABOUT_LINKS.issues
        : choice === contributing
          ? ABOUT_LINKS.contributing
          : undefined;
  if (url) await vscode.env.openExternal(vscode.Uri.parse(url));
}
