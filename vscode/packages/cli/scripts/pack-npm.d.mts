/** The package name the CLI is published under on npm. */
export declare const PUBLISHED_NAME: string;
/** The package.json that is published: the workspace's, renamed, without scripts and development dependencies. */
export declare function publishedManifest(
  manifest: Record<string, unknown>,
): Record<string, unknown>;
