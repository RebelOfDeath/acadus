// Patches the DOM part by part, by fingerprint. Adapted from TikZ Editor by Dominik Peters, MIT License, see
// packages/tikz-engine/vendor/LICENSE (canvas-panel/svg-dom-patcher.ts).
import type { SvgRenderModel, SvgRenderPart } from '@acadus/tikz-engine';

const SVG_NS = 'http://www.w3.org/2000/svg';

interface Installed {
  element: SVGElement;
  fingerprint: string;
  sourceId: string;
}

/** Removes what could run or load something. The engine escapes its text; this is a second wall. */
function sanitize(element: Element): void {
  for (const node of [element, ...element.querySelectorAll('*')]) {
    const name = node.localName;
    if (name === 'script' || name === 'foreignObject' || name === 'iframe') {
      node.remove();
      continue;
    }
    for (const attribute of [...node.attributes]) {
      const value = attribute.value.trim().toLowerCase();
      if (attribute.name.startsWith('on')) node.removeAttributeNode(attribute);
      else if (attribute.localName === 'href' && !/^(#|data:image\/)/.test(value))
        node.removeAttributeNode(attribute);
    }
  }
}

export class SvgLayer {
  readonly content = document.createElementNS(SVG_NS, 'g');
  readonly #defs = document.createElementNS(SVG_NS, 'defs');
  readonly #glyphs = document.createElementNS(SVG_NS, 'defs');
  readonly #parts = new Map<string, Installed>();
  readonly #known = new Set<string>();
  #defsFingerprint = '';
  #offset: { ids: ReadonlySet<string>; dx: number; dy: number } | undefined;

  constructor(svg: SVGSVGElement) {
    this.content.setAttribute('class', 'tz-content');
    svg.append(this.#defs, this.#glyphs, this.content);
  }

  update(model: SvgRenderModel): void {
    if (model.defsFingerprint !== this.#defsFingerprint) {
      this.#defsFingerprint = model.defsFingerprint;
      this.#defs.replaceChildren(...this.#parse(model.defs));
    }
    const glyphs = (model.glyphDefs ?? []).filter((def) => !this.#known.has(def));
    if (glyphs.length > 0) {
      for (const def of glyphs) this.#known.add(def);
      this.#glyphs.append(...this.#parse(glyphs));
    }

    const wanted = new Set(model.parts.map((part) => part.partId));
    for (const [id, installed] of this.#parts) {
      if (!wanted.has(id)) {
        installed.element.remove();
        this.#parts.delete(id);
      }
    }
    const changed = model.parts.filter(
      (p) => this.#parts.get(p.partId)?.fingerprint !== p.fingerprint,
    );
    const fresh = this.#parseParts(changed);
    let previous: SVGElement | null = null;
    for (const part of model.parts) {
      let installed = this.#parts.get(part.partId);
      const element = fresh.get(part);
      if (element) {
        installed?.element.remove();
        installed = { element, fingerprint: part.fingerprint, sourceId: part.sourceId };
        this.#parts.set(part.partId, installed);
      }
      if (!installed) continue;
      installed.sourceId = part.sourceId;
      const wantedNext: ChildNode | null = previous
        ? previous.nextSibling
        : this.content.firstChild;
      if (wantedNext !== installed.element)
        this.content.insertBefore(installed.element, wantedNext);
      previous = installed.element;
    }
    this.#applyOffset();
  }

  /** Shifts the parts of some elements without a new render, in SVG units (y down). Undefined ends it. */
  offset(value: { ids: ReadonlySet<string>; dx: number; dy: number } | undefined): void {
    this.#offset = value;
    this.#applyOffset();
  }

  #applyOffset(): void {
    const offset = this.#offset;
    for (const { element, sourceId } of this.#parts.values()) {
      const next = offset?.ids.has(sourceId) ? `${offset.dx}px ${offset.dy}px` : '';
      if (element.style.translate !== next) element.style.translate = next;
    }
  }

  #parse(markup: readonly string[]): Element[] {
    if (markup.length === 0) return [];
    const parsed = new DOMParser().parseFromString(
      `<svg xmlns="${SVG_NS}" xmlns:xlink="http://www.w3.org/1999/xlink">${markup.join('')}</svg>`,
      'image/svg+xml',
    );
    if (parsed.getElementsByTagName('parsererror').length > 0) return [];
    return [...parsed.documentElement.children].map((child) => {
      const element = document.importNode(child, true);
      sanitize(element);
      return element;
    });
  }

  #parseParts(parts: readonly SvgRenderPart[]): Map<SvgRenderPart, SVGElement> {
    const out = new Map<SvgRenderPart, SVGElement>();
    const all = this.#parse(parts.map((p) => p.markup));
    const oneEach = all.length === parts.length;
    parts.forEach((part, i) => {
      let element = oneEach ? (all[i] as SVGElement) : undefined;
      if (!element) {
        const found = this.#parse([part.markup]);
        if (found.length === 1) element = found[0] as SVGElement;
        else {
          element = document.createElementNS(SVG_NS, 'g');
          element.append(...found);
        }
      }
      element.setAttribute('data-part-id', part.partId);
      out.set(part, element);
    });
    return out;
  }
}
