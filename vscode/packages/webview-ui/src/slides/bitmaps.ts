import type { DeckPdf } from './pdf';

/** Drawn pages, newest used last, within a number of bytes. */

const BUDGET = 96 * 1024 * 1024;
const AT_ONCE = 2;

interface Job {
  key: string;
  priority: number;
  run(): Promise<HTMLCanvasElement>;
  resolve(canvas: HTMLCanvasElement | undefined): void;
}

export class PageBitmaps {
  readonly #kept = new Map<string, HTMLCanvasElement>();
  readonly #waiting = new Map<
    string,
    { promise: Promise<HTMLCanvasElement | undefined>; job: Job }
  >();
  #bytes = 0;
  #running = 0;

  constructor(private readonly budget = BUDGET) {}

  get bytes(): number {
    return this.#bytes;
  }

  static key = (pdf: DeckPdf, page: number, width: number) => `${pdf.id}/${page}/${width}`;

  /** The page when it is drawn already. */
  peek(pdf: DeckPdf, page: number, width: number): HTMLCanvasElement | undefined {
    const key = PageBitmaps.key(pdf, page, width);
    const canvas = this.#kept.get(key);
    if (canvas) {
      this.#kept.delete(key);
      this.#kept.set(key, canvas);
    }
    return canvas;
  }

  /** Draws a page, the lowest `priority` first. Undefined when it cannot be drawn, as after a newer compile. */
  get(
    pdf: DeckPdf,
    page: number,
    width: number,
    priority = 1,
  ): Promise<HTMLCanvasElement | undefined> {
    const drawn = this.peek(pdf, page, width);
    if (drawn) return Promise.resolve(drawn);
    const key = PageBitmaps.key(pdf, page, width);
    const waiting = this.#waiting.get(key);
    if (waiting) {
      waiting.job.priority = Math.min(waiting.job.priority, priority);
      return waiting.promise;
    }
    let job!: Job;
    const promise = new Promise<HTMLCanvasElement | undefined>((resolve) => {
      job = { key, priority, run: () => pdf.draw(page, width), resolve };
    });
    this.#waiting.set(key, { promise, job });
    this.#queue.push(job);
    this.#next();
    return promise;
  }

  readonly #queue: Job[] = [];

  #next(): void {
    while (this.#running < AT_ONCE && this.#queue.length > 0) {
      const best = this.#queue.reduce((a, b) => (b.priority < a.priority ? b : a));
      this.#queue.splice(this.#queue.indexOf(best), 1);
      this.#running++;
      void best
        .run()
        .then(
          (canvas) => {
            this.#keep(best.key, canvas);
            best.resolve(canvas);
          },
          () => best.resolve(undefined),
        )
        .finally(() => {
          this.#waiting.delete(best.key);
          this.#running--;
          this.#next();
        });
    }
  }

  #keep(key: string, canvas: HTMLCanvasElement): void {
    this.#kept.set(key, canvas);
    this.#bytes += canvas.width * canvas.height * 4;
    for (const [old, page] of this.#kept) {
      if (this.#bytes <= this.budget || old === key) break;
      this.#drop(old, page);
    }
  }

  #drop(key: string, canvas: HTMLCanvasElement): void {
    this.#bytes -= canvas.width * canvas.height * 4;
    this.#kept.delete(key);
  }

  /** Forgets the pages of a document that is closed. */
  forget(pdf: DeckPdf): void {
    for (const [key, canvas] of [...this.#kept])
      if (key.startsWith(`${pdf.id}/`)) this.#drop(key, canvas);
  }
}
