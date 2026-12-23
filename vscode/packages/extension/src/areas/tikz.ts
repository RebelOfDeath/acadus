import type { Area } from '../shell/areas';
import { activateTikz } from '../tikz/register';

/** The visual editor of TikZ pictures: custom editor, editor beside the source, CodeLens and commands. */
export const area: Area = { features: [activateTikz] };
