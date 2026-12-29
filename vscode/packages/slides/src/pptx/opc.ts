/** The parts of an Open XML package, their types and the relationships between them. */

import { attributes, escapeAttribute, utf8, XML_HEADER } from './xml';
import { zip, type ZipEntry } from './zip';

const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** The relationships of one part. Ids are `rId1`, `rId2` and so on, in the order they are asked for. */
export class Relationships {
  private readonly entries: { type: string; target: string; external: boolean }[] = [];

  constructor(private readonly folder: string) {}

  private add(type: string, target: string, external: boolean): string {
    let index = this.entries.findIndex((entry) => entry.type === type && entry.target === target);
    if (index < 0) index = this.entries.push({ type, target, external }) - 1;
    return `rId${index + 1}`;
  }

  /** `part` is the name of the part from the root of the package, without a slash in front. */
  part(type: string, part: string): string {
    const from = this.folder === '' ? [] : this.folder.split('/');
    const to = part.split('/');
    let shared = 0;
    while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared++;
    const target = '../'.repeat(from.length - shared) + to.slice(shared).join('/');
    return this.add(type.includes('://') ? type : `${OFFICE}/${type}`, target, false);
  }

  link(url: string): string {
    return this.add(`${OFFICE}/hyperlink`, url, true);
  }

  uses(part: string): boolean {
    const file = part.split('/').at(-1) ?? '';
    return this.entries.some(({ target, external }) => !external && target.endsWith(`/${file}`));
  }

  get empty(): boolean {
    return this.entries.length === 0;
  }

  xml(): string {
    const list = this.entries.map(
      ({ type, target, external }, index) =>
        `<Relationship${attributes({
          Id: `rId${index + 1}`,
          Type: type,
          Target: target,
          TargetMode: external ? 'External' : undefined,
        })}/>`,
    );
    return `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.join('')}</Relationships>`;
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export class Package {
  private readonly parts: { name: string; type: string; data: Uint8Array }[] = [];
  private readonly relationships = new Map<string, Relationships>();
  private readonly media: { name: string; type: string; data: Uint8Array }[] = [];

  /** The relationships of a part, or of the package itself for the empty name. */
  relationshipsOf(part: string): Relationships {
    let found = this.relationships.get(part);
    if (found === undefined) {
      found = new Relationships(part.split('/').slice(0, -1).join('/'));
      this.relationships.set(part, found);
    }
    return found;
  }

  /** Forgets the relationships of a part that is made anew. */
  discard(part: string): void {
    this.relationships.delete(part);
  }

  addXml(name: string, type: string, xml: string): void {
    this.parts.push({ name, type, data: utf8(XML_HEADER + xml) });
  }

  /** Adds a picture once and returns the name of its part. */
  addMedia(data: Uint8Array, type: 'png' | 'jpeg'): string {
    const known = this.media.find((entry) => sameBytes(entry.data, data));
    if (known) return known.name;
    const name = `ppt/media/image${this.media.length + 1}.${type === 'png' ? 'png' : 'jpg'}`;
    this.media.push({ name, type, data });
    return name;
  }

  build(modified: Date): Uint8Array {
    const overrides = this.parts
      .map(
        ({ name, type }) =>
          `<Override PartName="/${escapeAttribute(name)}" ContentType="${type}"/>`,
      )
      .join('');
    const types =
      `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>' +
      `${overrides}</Types>`;
    const entries: ZipEntry[] = [{ name: '[Content_Types].xml', data: utf8(types) }];
    const relationships = (part: string) => {
      const list = this.relationships.get(part);
      if (list === undefined || list.empty) return;
      const folders = part.split('/');
      const file = folders.pop() ?? '';
      const name = [...folders, '_rels', `${file}.rels`].join('/');
      entries.push({ name, data: utf8(list.xml()) });
    };
    relationships('');
    for (const { name, data } of this.parts) {
      entries.push({ name, data });
      relationships(name);
    }
    // A slide that was started and then made in another way can leave pictures behind.
    const lists = [...this.relationships.values()];
    for (const { name, data } of this.media) {
      if (lists.some((list) => list.uses(name))) entries.push({ name, data });
    }
    return zip(entries, modified);
  }
}
