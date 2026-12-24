const NEAR_BOTTOM = 48;
const FAR_FROM_BOTTOM = 400;
const ANCHOR = { minIndexForVisible: 0 };

/** The list is inverted: offset 0 is the newest row. */
export const placeAt = (offset: number) => ({ isAtBottom: offset < NEAR_BOTTOM, isFar: offset > FAR_FROM_BOTTOM });

/**
 * At the bottom the inverted list shows new rows by itself. An anchor there would move away from them and come back with
 * an animation, and a second update during the animation would leave the list above. Higher up it keeps the text being read.
 */
export const anchorAt = (isAtBottom: boolean) => (isAtBottom ? undefined : ANCHOR);
