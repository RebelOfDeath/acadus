import { activateReview } from '../review';
import type { Area } from '../shell/areas';

/** The review editor behind `Prompts.review` (E5). */
export const area: Area = { features: [activateReview] };
