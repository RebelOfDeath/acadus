import {
  AgentServiceKey,
  type AcadusWorkspace,
  NO_OPERATION,
  type Operation,
  serviceKey,
  isCancellation,
} from '../contracts';
import { failedCitationReport, type CitationReport } from '../model/problems';
import { BibSyncServiceKey } from './BibSyncService';
import { ARS_REPORT_SCHEMA, parseArsJsonReport, parseArsLegacyOutput } from './citationReport';

const CLI_TIMEOUT_MS = 120_000;
const SCRIPT_TIMEOUT_MS = 120_000;

function firstChars(text: string, count = 500): string {
  return text.slice(0, count);
}

/**
 * Checks the manuscript's citations with ARS (academic-research-skills). Every way the check can fail to run
 * comes back as `CitationReport.failure`, never as a report with zero unresolved citations. Kotlin:
 * `ArsAdapter`.
 *
 * `claude-cli` mode runs a read-only agent job through the {@link AgentService} (role `citation-check`, JSON
 * reply checked against {@link ARS_REPORT_SCHEMA}). `local-scripts` mode runs the checkout's
 * `scripts/verify_passport.py` with `python3`.
 */
export class ArsAdapter {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get settings() {
    return this.workspace.platform.settings;
  }

  isConfigured(): boolean {
    switch (this.settings.get('acadus.citations.mode')) {
      case 'off':
        return false;
      case 'claude-cli':
        return this.settings.get('acadus.citations.claudeExecutablePath').trim() !== '';
      case 'local-scripts':
        return this.settings.get('acadus.citations.arsCheckoutPath').trim() !== '';
    }
  }

  /** Check the first `.bib` file the root document declares (see `BibSyncService.bibliographyFiles`). */
  async checkProjectCitations(operation: Operation = NO_OPERATION): Promise<CitationReport> {
    if (!this.isConfigured()) return failedCitationReport('ARS is not configured');
    const bib = (await this.workspace.get(BibSyncServiceKey).bibliographyFiles())[0];
    if (bib === undefined) {
      return failedCitationReport(
        'No bibliography found. Declare the .bib file with \\bibliography{} or \\addbibresource{} in the root document.',
      );
    }
    return await this.checkCitations(bib, operation);
  }

  async checkCitations(
    bibPath: string,
    operation: Operation = NO_OPERATION,
  ): Promise<CitationReport> {
    switch (this.settings.get('acadus.citations.mode')) {
      case 'off':
        return failedCitationReport('ARS is not configured');
      case 'claude-cli':
        return await this.checkViaCli(
          bibPath,
          this.settings.get('acadus.citations.claudeExecutablePath'),
          operation,
        );
      case 'local-scripts':
        return await this.checkViaLocalScripts(
          bibPath,
          this.settings.get('acadus.citations.arsCheckoutPath'),
          operation,
        );
    }
  }

  private async checkViaCli(
    bibPath: string,
    cliPath: string,
    operation: Operation,
  ): Promise<CitationReport> {
    operation.progress.report({ message: 'Checking citations via ARS...' });
    try {
      // /ars-citation-check runs the academic-paper skill in citation-check mode and takes no formal
      // arguments, so the bib path and the shape of the answer are spelled out in plain language.
      const prompt =
        '/ars-citation-check\n\n' +
        `Check citations against the bibliography at ${bibPath}. ` +
        'Reply with only a single JSON object matching ' +
        '{"version":1,"checked":<int>,"unresolved":[{"key":"...","reason":"..."}],"warnings":[...]}.';
      const result = await this.workspace.get(AgentServiceKey).run(
        {
          role: 'citation-check',
          kind: 'agentic',
          prompt,
          workspace: this.workspace.root,
          permissions: { profile: 'read-only', allowedTools: [], deniedTools: [] },
          output: { type: 'json-schema', schema: ARS_REPORT_SCHEMA },
          limits: { timeoutMs: CLI_TIMEOUT_MS },
          needs: ['claude_code_skills'],
          executable: cliPath,
        },
        operation,
      );
      switch (result.status) {
        case 'succeeded':
          break;
        case 'cancelled':
          return failedCitationReport('The citation check was cancelled.');
        case 'timed_out':
          return failedCitationReport(
            `ARS did not answer within ${CLI_TIMEOUT_MS / 1000} seconds.`,
          );
        // The prompt asks for the JSON contract only. Anything else means the check did not happen as
        // asked, and the line-counting legacy parser would pass it off as a result.
        case 'invalid_output':
          return failedCitationReport(
            `ARS replied without the expected JSON report:\n${firstChars(result.text)}`,
          );
        case 'failed':
          return failedCitationReport(`ARS check failed: ${result.error ?? 'null'}`);
      }
      return (
        parseArsJsonReport(result.text) ??
        failedCitationReport(
          `ARS replied without the expected JSON report:\n${firstChars(result.text)}`,
        )
      );
    } catch (error) {
      this.workspace.platform.log.warn(
        `ARS CLI check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return failedCitationReport(
        `ARS check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async checkViaLocalScripts(
    bibPath: string,
    checkoutPath: string,
    operation: Operation,
  ): Promise<CitationReport> {
    operation.progress.report({ message: 'Checking citations via ARS scripts...' });
    try {
      const scriptPath = `${checkoutPath}/scripts/verify_passport.py`;
      const run = (argv: string[]) =>
        this.workspace.platform.process.run({
          argv,
          cwd: this.workspace.root,
          timeoutMs: SCRIPT_TIMEOUT_MS,
          token: operation.token,
        });
      // Try the versioned JSON output first. Its cancellation is not checked here: when it is cancelled
      // the second run still starts, as in the Kotlin code.
      const first = await run(['python3', scriptPath, '--json', bibPath]);
      const parsed = parseArsJsonReport(first.stdout);
      if (parsed) return parsed;

      const second = await run(['python3', scriptPath, bibPath]);
      if (second.cancelled) return failedCitationReport('The citation check was cancelled.');
      if (second.timedOut) {
        return failedCitationReport(
          `The ARS script did not finish within ${SCRIPT_TIMEOUT_MS / 1000} seconds.`,
        );
      }
      if (second.startError !== undefined) {
        return failedCitationReport(`ARS check failed: ${second.startError.message}`);
      }
      if (second.exitCode !== 0) {
        const detail = second.stderr.trim() !== '' ? second.stderr : second.stdout;
        return failedCitationReport(
          `The ARS script exited with code ${second.exitCode}:\n${firstChars(detail)}`,
        );
      }
      return parseArsLegacyOutput(second.stdout, second.stderr);
    } catch (error) {
      if (isCancellation(error)) return failedCitationReport('The citation check was cancelled.');
      this.workspace.platform.log.warn(
        `ARS local scripts check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return failedCitationReport(
        `ARS check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

export const ArsAdapterKey = serviceKey<ArsAdapter>('acadus.references.ars');
