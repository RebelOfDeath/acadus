/**
 * The titles of the quick picks that the extension showed, oldest first. The integration tests read them
 * through `AcadusApi.shownQuickPicks()` to know when a pick is on screen, because keys sent to the
 * window before that go nowhere and a fixed pause is too short on a busy machine.
 */
const shown: string[] = [];

/** Record that a quick pick with this title was shown. Keeps the last 100. */
export function recordShownPick(title: string): void {
  shown.push(title);
  if (shown.length > 100) shown.shift();
}

export function shownQuickPicks(): readonly string[] {
  return shown;
}
