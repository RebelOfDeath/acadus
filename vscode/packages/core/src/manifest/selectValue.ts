import { extractCsv } from './CsvSelector';
import { extractJson } from './JsonSelector';

/**
 * The text a value artifact's `selector` finds in a file's text: the CSV selector for `csv:`, the JSON
 * selector for anything else. Kotlin: `FingerprintService.extractValue`.
 */
export function selectValue(content: string, selector: string): string | null {
  return selector.startsWith('csv:')
    ? extractCsv(content, selector)
    : extractJson(content, selector);
}
