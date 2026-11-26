import type { Area } from '../shell/areas';
import { activateViews } from '../views';

/** The sidebar views. Registered synchronously, so the shell registers no placeholder for the views it claims (E4). */
export const area: Area = { features: [activateViews] };
