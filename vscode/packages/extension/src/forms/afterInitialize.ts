/** What the steps after a successful Initialize need from the editor. Faked in the unit test. */
export interface AfterInitializeHost {
  /** Whether the manuscript file exists. */
  exists(manuscriptPath: string): Promise<boolean>;
  /** Open the file in an editor of its own (not a preview tab) and make it the active one. */
  show(manuscriptPath: string): Promise<void>;
  run(command: string): Promise<unknown>;
}

/**
 * Open the manuscript, show the PDF preview beside it and start a compile, as the plugin does after the first
 * initialization (ACT-01: "the root document opens beside a compiling PDF"). The preview opens whatever
 * `acadus.pdf.openPreviewAutomatically` says, because the user just asked for a project. It opens before the
 * compile, which can take long, and shows "No PDF yet" until the PDF exists. A preview that cannot open does
 * not stop the compile.
 */
export async function afterInitialize(
  host: AfterInitializeHost,
  manuscriptPath: string,
): Promise<void> {
  if (await host.exists(manuscriptPath)) {
    await host.show(manuscriptPath);
    try {
      await host.run('acadus.openPdfPreview');
    } catch {
      // The viewer is optional here: the manuscript is open and the compile below still runs.
    }
  }
  await host.run('acadus.compile');
}
