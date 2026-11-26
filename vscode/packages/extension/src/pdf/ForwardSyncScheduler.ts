/**
 * The request guards of forward SyncTeX (XC-41, MAN-63): a 200 ms debounce where a newer request replaces the
 * pending one, a skipped scroll-triggered sync for a line already shown at the same PDF version, a scroll event
 * right after a caret move ignored (the editor revealing the caret is not scrolling), and no sync for a short
 * while after an inverse jump (the caret move it causes is not the user's). The plugin always uses the caret
 * line, for scrolling too, although its documentation says the middle line; this follows the code.
 */

export interface SyncRequest {
  texPath: string;
  /** 1-based caret line. */
  line: number;
  /** A caret move (draws the band) or a scroll (does not). */
  isCaret: boolean;
}

export interface SyncTarget {
  pdf: string;
  /** Modification time of the PDF, part of the "already synced" key. */
  mtime: number;
}

export interface SchedulerDeps {
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** The follow-caret setting. */
  enabled(): boolean;
  /** A cheap check before anything is scheduled: is a viewer of a manuscript visible? */
  hasVisibleViewer(): boolean;
  lastInverseAt(): number;
  /** The PDF to sync with for a file, or undefined when there is none. Runs once per request, after the debounce. */
  resolveTarget(req: SyncRequest): Promise<SyncTarget | undefined>;
  /** Run the lookup and move the viewers. True when the PDF was moved. */
  run(req: SyncRequest, target: SyncTarget): Promise<boolean>;
}

export const DEBOUNCE_MS = 200;
export const INVERSE_QUIET_MS = 700;
export const CARET_REVEAL_MS = 100;

export class ForwardSyncScheduler {
  private timer: unknown;
  private seq = 0;
  private lastCaretAt = Number.NEGATIVE_INFINITY;
  private lastSynced: { line: number; pdf: string; mtime: number } | undefined;

  constructor(private readonly d: SchedulerDeps) {}

  /** Called for every caret move and visible-range change of a `.tex` editor. Does almost nothing until a viewer is visible. */
  notify(req: SyncRequest): void {
    if (!this.d.enabled() || !this.d.hasVisibleViewer()) return;
    const now = this.d.now();
    if (now - this.d.lastInverseAt() < INVERSE_QUIET_MS) return;
    if (req.isCaret) this.lastCaretAt = now;
    else if (now - this.lastCaretAt < CARET_REVEAL_MS) return;
    if (this.timer !== undefined) this.d.clearTimer(this.timer);
    const mine = ++this.seq;
    this.timer = this.d.setTimer(() => {
      this.timer = undefined;
      void this.fire(req, mine);
    }, DEBOUNCE_MS);
  }

  /** Forget what was synced, for a command that must always run. */
  reset(): void {
    this.lastSynced = undefined;
  }

  dispose(): void {
    if (this.timer !== undefined) this.d.clearTimer(this.timer);
    this.timer = undefined;
    this.seq++;
  }

  private async fire(req: SyncRequest, mine: number): Promise<void> {
    const target = await this.d.resolveTarget(req);
    if (!target || mine !== this.seq) return;
    const same =
      this.lastSynced &&
      this.lastSynced.line === req.line &&
      this.lastSynced.pdf === target.pdf &&
      this.lastSynced.mtime === target.mtime;
    // A scroll event for a line that was just synced runs no process and moves nothing.
    if (!req.isCaret && same) return;
    if (await this.d.run(req, target))
      this.lastSynced = { line: req.line, pdf: target.pdf, mtime: target.mtime };
  }
}
