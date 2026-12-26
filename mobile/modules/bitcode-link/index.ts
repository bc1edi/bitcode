import { requireNativeModule, type NativeModule } from 'expo';
import type { BitcodeLink, BitcodeLinkEvents } from './src/BitcodeLink.types.ts';

export * from './src/BitcodeLink.types.ts';

export default requireNativeModule<BitcodeLink & NativeModule<BitcodeLinkEvents>>('BitcodeLink');
