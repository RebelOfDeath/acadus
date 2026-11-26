import { objList, optStr, str, strList } from '../args';
import { type ArtifactSpec, ManifestOps } from '../ManifestOps';
import type { ToolHandlers } from '../ToolContext';

/** Handlers of the manifest toolset (parity item AGT-41). Kotlin: `AcadusManifestToolset`. */
export const manifestTools: ToolHandlers = {
  acadus_detect_artifacts: (ctx, args) =>
    new ManifestOps(ctx.workspace).detectArtifacts(str(args, 'script')),

  acadus_declare_artifact: (ctx, args) =>
    new ManifestOps(ctx.workspace).declareArtifact(
      str(args, 'script'),
      {
        id: str(args, 'artifactId'),
        kind: str(args, 'kind'),
        path: str(args, 'path'),
        selector: optStr(args, 'selector'),
        format: optStr(args, 'format'),
      },
      optStr(args, 'producerId'),
      strList(args, 'extraInputs'),
    ),

  acadus_register_producer: (ctx, args) =>
    new ManifestOps(ctx.workspace).registerProducer(
      str(args, 'script'),
      optStr(args, 'producerId'),
      args.artifacts === undefined ? null : objList<ArtifactSpec>(args, 'artifacts'),
      strList(args, 'inputs'),
      optStr(args, 'interpreter'),
    ),
};
