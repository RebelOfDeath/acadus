/**
 * The idea a knowledge base page shows: its address fragment is `#/x/ideation/idea/<idea id>` with an id of the
 * form `idea-<slug>-<6 characters>`. `undefined` for any other page.
 */
export function ideaIdOfHash(hash: string): string | undefined {
  const match = /^#\/x\/ideation\/idea\/(idea-[a-z0-9-]+-[a-z2-7]{6})(?:[/?].*)?$/.exec(hash);
  return match?.[1];
}
