// About Acadus (XC-30): the text and the links of the plugin's dialog.

export const ABOUT_SUMMARY =
  'Keeps a manuscript in sync with the code and data that produced it: provenance, staleness, regeneration, and reviewable prose rewrites.';
export const ABOUT_DISCLAIMER =
  'An internal JetBrains Research project, maintained on the side. It is not an officially supported product, and there is no dedicated support team behind it.';

export const ABOUT_LINKS = {
  documentation: 'https://github.com/JetBrains-Research/acadus-vscode#readme',
  issues: 'https://jetbrains.enterprise.slack.com/archives/C0BL62HUXB6',
  contributing: 'https://github.com/JetBrains-Research/acadus',
} as const;

export interface AboutContent {
  title: string;
  heading: string;
  detail: string;
}

export function aboutContent(version: string): AboutContent {
  return {
    title: 'About Acadus',
    heading: `Acadus ${version}`.trim(),
    detail: [
      ABOUT_SUMMARY,
      ABOUT_DISCLAIMER,
      'Issues and requests: #acadus-plugin-support',
      'Contributing: github.com/JetBrains-Research/acadus',
    ].join('\n\n'),
  };
}
