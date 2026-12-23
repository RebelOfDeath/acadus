/** The package name the CLI is published under on npm. */
export declare const PUBLISHED_NAME: string;
/** The package.json that is published: the workspace's, renamed, without scripts and development dependencies. */
export declare function publishedManifest(
  manifest: Record<string, unknown>,
): Record<string, unknown>;
/** Files the package cannot go without, relative to it. */
export declare const REQUIRED_FILES: readonly string[];
/** The required files that `folder` does not have. */
export declare function missingFiles(folder: string): string[];
