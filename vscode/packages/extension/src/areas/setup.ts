import type { Area } from '../shell/areas';
import { activateSetup } from '../setup';

/** Starting one feature of the shared list, from the Overview, the walkthrough or the Command Palette. */
export const area: Area = { features: [activateSetup] };
