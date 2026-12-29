// The public face of the TikZ engine. Everything outside this package imports from here and never from
// vendor/, so an upstream update touches this package only.
export { TikzSession, parseFigures, smallestChange } from './session';
export type {
  EditOutcome,
  EngineDiagnostic,
  FigureInfo,
  GraphicAsset,
  SessionInput,
  SessionSnapshot,
  TextRange,
} from './session';
export {
  buildSnapContext,
  snapHandlePosition,
  snapSelectionTranslation,
  snapToolPointer,
} from '@tikz-editor/core/edit/snapping/index';
export { getEditActionAvailability } from '@tikz-editor/core/edit/action-availability';
export { getInspectorDescriptor } from '@tikz-editor/core/edit/inspector';
export { buildSetPropertyActionsForTargets } from '@tikz-editor/core/edit/property-registry';
export { createEditGeometrySession } from '@tikz-editor/core/edit/geometry-session';
export { worldPoint } from '@tikz-editor/core/coords/points';
export { pt, px } from '@tikz-editor/core/coords/scalars';
export type {
  EditAction,
  EditActionResult,
  ElementTemplate,
  ResizeRole,
} from '@tikz-editor/core/edit/actions';
export type { EditGeometrySession } from '@tikz-editor/core/edit/geometry-session';
export type {
  InspectorDescriptor,
  InspectorProperty,
  InspectorSection,
  SetPropertyWriteTarget,
} from '@tikz-editor/core/edit/inspector/types';
export type { SnapContext, SnapLine, SnapResult } from '@tikz-editor/core/edit/snapping/types';
export type { EditHandle, NodeAnchorTarget, SceneElement } from '@tikz-editor/core/semantic/types';
export type { SvgRenderModel, SvgRenderPart, SvgViewBox } from '@tikz-editor/core/svg/types';
export type { WorldBounds, WorldPoint } from '@tikz-editor/core/coords/points';
// Writing what the inspector shows.
export {
  buildPropertyMutationsFromRequest,
  candidateKeysForProperty,
} from '@tikz-editor/core/edit/property-registry';
export type { PropertyWriteMutation } from '@tikz-editor/core/edit/property-registry';
export {
  buildArrowTipSetPropertyMutation,
  buildNodeFontSetPropertyMutation,
  buildPathMorphingDecorationSetPropertyMutations,
} from '@tikz-editor/core/edit/property-write-builders';
export { setIncludegraphicsOption } from '@tikz-editor/core/beamer/deck-edit-actions';
export {
  TIKZPICTURE_GLOBAL_TARGET_ID,
  makeStyleSourceTargetId,
} from '@tikz-editor/core/edit/property-target';
export { PT_PER_CM, describePicture, unionBox } from './describe';
export type {
  Box,
  DescribedElement,
  DescribedNode,
  DescribedPath,
  ElementKind,
  ElementStyle,
  PictureDescription,
} from './describe';
export { checkPicture } from './checks';
export type { CheckOptions, Finding, FixOperation } from './checks';
export {
  UnsupportedIcon,
  hasOwnColors,
  iconPicture,
  iconPreview,
  iconToTikz,
  pictureIcon,
} from './icons';
export type { IconShape, IconTikzOptions } from './icons';
