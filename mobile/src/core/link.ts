import type { BitcodeLink, BitcodeLinkEvents } from '../../modules/bitcode-link/src/BitcodeLink.types.ts';

/** The native module as JavaScript sees it: the calls of BitcodeLink plus its events. */
export type LinkPort = BitcodeLink & {
  addListener<K extends keyof BitcodeLinkEvents>(event: K, listener: BitcodeLinkEvents[K]): { remove(): void };
};
