const NEAR_END = 48;
const FAR_FROM_END = 400;

export type View = { offset: number; content: number; viewport: number };
export type Place = View & { isFollowing: boolean; isFar: boolean };

/** A chat opens at its newest row. */
export const START: Place = { offset: 0, content: 0, viewport: 0, isFollowing: true, isFar: false };

/**
 * The list follows the newest row while the user is at the end. Only a scroll in a list of the same size takes the user
 * away from there: new rows, rows measured again and the keyboard also move the end, and then the list has to catch up.
 */
export function placeAfter(last: Place, { offset, content, viewport }: View): Place {
  const distance = content - viewport - offset;
  const hasMoved = content === last.content && viewport === last.viewport;
  const isFollowing = distance < NEAR_END || (last.isFollowing && !hasMoved);
  return { offset, content, viewport, isFollowing, isFar: !isFollowing && distance > FAR_FROM_END };
}
