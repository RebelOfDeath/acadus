/** A version of a document that only rises, also when the editor closes the document and opens it again. */
export class DocumentVersions {
  private readonly seen = new Map<string, { text: string; version: number }>();

  of(key: string, text: string): number {
    const known = this.seen.get(key);
    if (known?.text === text) return known.version;
    const version = (known?.version ?? 0) + 1;
    this.seen.set(key, { text, version });
    return version;
  }
}
