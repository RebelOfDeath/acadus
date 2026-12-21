/**
 * The MCP Apps resources of `acadus mcp`: two `ui://` HTML cards and the tools that show them. A host that
 * renders MCP Apps (the `io.modelcontextprotocol/ui` extension) reads the card named in a tool's
 * `_meta.ui.resourceUri` and shows it next to the tool's result. Other hosts ignore the field, and every
 * tool result stays the same text.
 */

/** Bundled by scripts/build-cards.mjs and defined by the build and the tests. */
declare const __ACADUS_CARD_SCRIPT__: string | undefined;
declare const __ACADUS_CARD_CSS__: string | undefined;

/** The MIME type of an MCP Apps HTML resource. */
export const CARD_MIME_TYPE = 'text/html;profile=mcp-app';

export const STATUS_CARD_URI = 'ui://acadus/status-card.html';
export const REWRITE_CARD_URI = 'ui://acadus/rewrite-card.html';

interface CardInfo {
  uri: string;
  name: string;
  title: string;
  description: string;
  /** The `data-card` value the script renders. */
  card: 'status' | 'rewrites';
}

const CARDS: readonly CardInfo[] = [
  {
    uri: STATUS_CARD_URI,
    name: 'status-card',
    title: 'Acadus status',
    description:
      'Stale results by producer, with buttons to regenerate them and to explain why they are stale.',
    card: 'status',
  },
  {
    uri: REWRITE_CARD_URI,
    name: 'rewrite-card',
    title: 'Acadus proposed rewrites',
    description:
      'Proposed manuscript rewrites with the changed numbers highlighted, to approve or reject one by one.',
    card: 'rewrites',
  },
];

/** The tools that show a card, and which. */
export const CARD_TOOLS: Readonly<Record<string, string>> = {
  acadus_status: STATUS_CARD_URI,
  acadus_list_pending_rewrites: REWRITE_CARD_URI,
  acadus_regenerate: REWRITE_CARD_URI,
  acadus_regenerate_all_stale: REWRITE_CARD_URI,
};

/**
 * The `_meta` of a tool that shows a card: `ui.resourceUri`, and the older flat key `ui/resourceUri` that
 * the SDK's `registerAppTool` also writes for hosts that read only that one.
 */
export function cardToolMeta(toolName: string): Record<string, unknown> | undefined {
  const uri = CARD_TOOLS[toolName];
  if (uri === undefined) return undefined;
  return { ui: { resourceUri: uri }, 'ui/resourceUri': uri };
}

/** The entries of `resources/list`. */
export function cardResources(): {
  uri: string;
  name: string;
  title: string;
  description: string;
  mimeType: string;
}[] {
  return CARDS.map(({ uri, name, title, description }) => ({
    uri,
    name,
    title,
    description,
    mimeType: CARD_MIME_TYPE,
  }));
}

/** The `resources/read` result of a card, or `undefined` for another URI. */
export function readCard(uri: string):
  | {
      contents: { uri: string; mimeType: string; text: string; _meta: Record<string, unknown> }[];
    }
  | undefined {
  const card = CARDS.find((c) => c.uri === uri);
  if (card === undefined) return undefined;
  return {
    contents: [
      {
        uri,
        mimeType: CARD_MIME_TYPE,
        text: cardHtml(card),
        // No csp: the card loads nothing, so the host's restrictive default applies.
        _meta: { ui: { prefersBorder: true } },
      },
    ],
  };
}

function cardHtml(card: CardInfo): string {
  const script = typeof __ACADUS_CARD_SCRIPT__ === 'string' ? __ACADUS_CARD_SCRIPT__ : '';
  const css = typeof __ACADUS_CARD_CSS__ === 'string' ? __ACADUS_CARD_CSS__ : '';
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${card.title}</title>`,
    `<style>${inline(css, 'style')}</style>`,
    '</head>',
    `<body data-card="${card.card}">`,
    '<main id="app" aria-busy="false"></main>',
    '<p id="live" class="live" role="status" aria-live="polite"></p>',
    `<script>${inline(script, 'script')}</script>`,
    '</body>',
    '</html>',
  ].join('\n');
}

/** Text that cannot close the element it sits in. */
function inline(text: string, tag: 'script' | 'style'): string {
  return text.replace(new RegExp(`</(${tag})`, 'gi'), '<\\/$1');
}
