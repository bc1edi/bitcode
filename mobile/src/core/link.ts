import type { BitcodeLink, BitcodeLinkEvents } from '../../modules/bitcode-link/src/BitcodeLink.types.ts';

/** The native module as JavaScript sees it: the calls of BitcodeLink plus its events. */
export type LinkPort = BitcodeLink & {
  /** Monotonic time since the phone started, suspensions included. */
  elapsedRealtimeMs(): number;
  /** Copies text marked as sensitive, so that Android shows no preview of it. */
  copyText(text: string): Promise<void>;
  addListener<K extends keyof BitcodeLinkEvents>(event: K, listener: BitcodeLinkEvents[K]): { remove(): void };
};
