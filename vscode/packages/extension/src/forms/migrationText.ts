// The header lines of the template migration review (SUP-26, `TemplateMigrationReviewDialog`).

export interface MigrationHeaderInput {
  compileSucceeded: boolean;
  compileErrorSummary: string | null;
  /** The migration summary the agent wrote, or why it did not finish. */
  agentSummary: string;
  /** The venue files that are applied without review. */
  infraChanges: readonly { kind: 'added' | 'removed' | 'modified'; path: string }[];
}

const MARKS = { added: '+', removed: '-', modified: '~' } as const;

/** "Migrated manuscript compiles successfully." or the warning, with the first error. */
export function compileStatusLine(
  input: Pick<MigrationHeaderInput, 'compileSucceeded' | 'compileErrorSummary'>,
): string {
  const base = input.compileSucceeded
    ? '✓ Migrated manuscript compiles successfully.'
    : '⚠ Migrated manuscript did NOT compile cleanly. Review before applying.';
  return input.compileErrorSummary ? `${base} ${input.compileErrorSummary}` : base;
}

/** "Also applying automatically (venue class/style files): + a.cls, ~ b.sty" or the note that none changed. */
export function infraLine(infra: MigrationHeaderInput['infraChanges']): string {
  if (infra.length === 0) return 'No venue infrastructure files changed.';
  return (
    'Also applying automatically (venue class/style files): ' +
    infra.map((change) => `${MARKS[change.kind]} ${change.path}`).join(', ')
  );
}

/** The summary above the files of the migration review: compile status, venue files, then the agent's summary. */
export function migrationSummary(input: MigrationHeaderInput): string {
  return [compileStatusLine(input), infraLine(input.infraChanges), input.agentSummary]
    .filter((part) => part.trim() !== '')
    .join('\n\n');
}
