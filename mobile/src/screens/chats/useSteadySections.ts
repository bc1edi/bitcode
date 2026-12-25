import { useRef, useState } from 'react';
import type { Chat } from '../../core/types';
import { keepPlaces, type ChatSection } from './sections.ts';

/** Rows never move under the finger: while the list is touched or scrolls they keep their places, and are sorted again after. */
export function useSteadySections(sections: ChatSection[], chats: Chat[]) {
  const [isHeld, setHeld] = useState(false);
  const shown = useRef(sections);
  const isScrolling = useRef(false);
  const steady = isHeld ? keepPlaces(shown.current, chats) : sections;
  shown.current = steady;
  const hold = () => setHeld(true);
  const release = () => {
    if (!isScrolling.current) setHeld(false);
  };
  const handlers = {
    onTouchStart: hold,
    onTouchEnd: release,
    onTouchCancel: release,
    onScrollBeginDrag: () => {
      isScrolling.current = true;
      hold();
    },
    // Without speed left, no event tells that the scroll is over.
    onScrollEndDrag: ({ nativeEvent }: { nativeEvent: { velocity?: { y: number } } }) => {
      if (nativeEvent.velocity?.y) return;
      isScrolling.current = false;
      setHeld(false);
    },
    onMomentumScrollEnd: () => {
      isScrolling.current = false;
      setHeld(false);
    },
  };
  return { sections: steady, handlers };
}
