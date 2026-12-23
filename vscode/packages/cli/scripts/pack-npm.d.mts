export const PUBLISHED_NAME: string;
export const TIKZ_NAME: string;
export const MAX_CLI_BYTES: number;
export const TIKZ_REQUIRED_FILES: readonly string[];
export function missingFiles(folder: string, required?: readonly string[]): string[];
export function peerRange(version: string): string;
export function publishedManifest(manifest: Record<string, unknown>): Record<string, unknown>;
export function tikzManifest(cli: Record<string, unknown>): Record<string, unknown>;
