import type { Area } from '../shell/areas';
import { activateSlides } from '../slides/register';

/** The slide editor for Beamer decks: custom editor, editor beside the source, CodeLens, export and presenting. */
export const area: Area = { features: [activateSlides] };
