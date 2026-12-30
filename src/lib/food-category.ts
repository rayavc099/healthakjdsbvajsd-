/**
 * The food categories a photo or a voice cannot settle on its own.
 *
 * Oil, sauce and dressing are the ingredients a person says out loud but
 * that no camera can weigh. They are shared vocabulary: the photo flow
 * (P2-T05) and the voice flow (P2-T07) must ask about them in the same
 * way, or the app would contradict itself between the two screens.
 */

/** The categories that are always a QUESTION, never an automatic line. */
export const HIDDEN_CATEGORIES = ["oil", "sauce", "dressing"] as const;

/**
 * Is this category something the user has to answer for?
 *
 * A hidden ingredient is never given an automatic amount: the person
 * knows how much oil went in, the app does not.
 */
export function isHiddenCategory(category: string | null | undefined): boolean {
  if (!category) return false;
  const value = category.trim().toLowerCase();
  return (HIDDEN_CATEGORIES as readonly string[]).includes(value);
}
