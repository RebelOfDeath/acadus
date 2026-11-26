/** What the status bar item shows. `severity` picks the background colour: `none` or `warning`. */
export interface StatusView {
  readonly visible: boolean;
  readonly text: string;
  readonly tooltip: string;
  readonly severity: 'none' | 'warning';
}

interface FolderStatus {
  name: string;
  stale: number;
  running: Set<string>;
}

/**
 * The state behind the status bar item (parity item: the project's state at a glance). It is a reducer over
 * the workspace events (`stalenessUpdated`, `runStarted`, `runFinished`): nothing polls. One entry per
 * tracked folder, summed for the item and listed in the tooltip.
 */
export class StatusModel {
  private readonly folders = new Map<string, FolderStatus>();

  addFolder(root: string, name: string): void {
    if (!this.folders.has(root)) this.folders.set(root, { name, stale: 0, running: new Set() });
  }

  removeFolder(root: string): void {
    this.folders.delete(root);
  }

  setStale(root: string, count: number): void {
    const folder = this.folders.get(root);
    if (folder) folder.stale = Math.max(0, count);
  }

  runStarted(root: string, runId: string): void {
    this.folders.get(root)?.running.add(runId);
  }

  runFinished(root: string, runId: string): void {
    this.folders.get(root)?.running.delete(runId);
  }

  view(): StatusView {
    const folders = [...this.folders.values()];
    if (folders.length === 0) return { visible: false, text: '', tooltip: '', severity: 'none' };
    const stale = folders.reduce((sum, folder) => sum + folder.stale, 0);
    const running = folders.reduce((sum, folder) => sum + folder.running.size, 0);
    const describe = (folder: FolderStatus): string => {
      const parts = [
        folder.running.size > 0 ? `${count(folder.running.size, 'run')} running` : undefined,
        folder.stale > 0 ? `${folder.stale} stale` : 'up to date',
      ].filter((part): part is string => part !== undefined);
      return folders.length > 1 ? `${folder.name}: ${parts.join(', ')}` : parts.join(', ');
    };
    const tooltip = ['Acadus', ...folders.map(describe)].join('\n');
    if (running > 0) {
      return {
        visible: true,
        text: `$(sync~spin) Acadus: ${count(running, 'run')}`,
        tooltip,
        severity: 'none',
      };
    }
    if (stale > 0) {
      return {
        visible: true,
        text: `$(warning) Acadus: ${stale} stale`,
        tooltip,
        severity: 'warning',
      };
    }
    return { visible: true, text: '$(pass) Acadus', tooltip, severity: 'none' };
  }
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}
