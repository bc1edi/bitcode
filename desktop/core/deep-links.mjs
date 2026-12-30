// Links of the scheme bitcode: any web page or program can open one, so a link only names a screen.
// The whole text is matched, never decoded: what is not in this list has no other reading.
const MAX_LENGTH = 512;
const PREFIX = /^bitcode:\/\//i;
const CHAT = /^chat\/([A-Za-z0-9_-]{1,80})$/;
const SCREENS = { pair: 'pair', wallet: 'wallet', 'wallet/review': 'review' };

const accepted = link => ({ ok: true, link });
const refused = reason => ({ ok: false, reason });

export function parseLink(text) {
  if (typeof text !== 'string' || !text || text.length > MAX_LENGTH) return refused('INVALID_LENGTH');
  if (/[^\x21-\x7e]/.test(text)) return refused('INVALID_CHARACTERS');
  if (!PREFIX.test(text)) return refused('UNSUPPORTED_SCHEME');
  const target = text.replace(PREFIX, '');
  if (/[?#]/.test(target)) return refused('UNEXPECTED_PARAMETERS');
  if (Object.hasOwn(SCREENS, target)) return accepted({ route: SCREENS[target] });
  const chatId = CHAT.exec(target)?.[1];
  return chatId ? accepted({ route: 'chat', chatId }) : refused('ROUTE_NOT_ALLOWED');
}

// Null when the program was started without a link.
export function linkFromArguments(argv) {
  const links = argv.filter(argument => /^\s*bitcode:/i.test(argument));
  if (!links.length) return null;
  return links.length === 1 ? parseLink(links[0]) : refused('SEVERAL_LINKS');
}

// Keeps the last link until the window, which may still be loading, takes it.
export function createLinkInbox({ onReceived }) {
  let waiting = null;
  return {
    // True when the arguments carry a link, even a refused one: the caller then ignores the flags beside it.
    receive(argv) {
      const received = linkFromArguments(argv);
      if (!received) return false;
      waiting = received;
      onReceived(received);
      return true;
    },
    take() { const taken = waiting; waiting = null; return taken; }
  };
}
