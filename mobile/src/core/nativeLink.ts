import { requireNativeModule } from 'expo';
import type { LinkPort } from './link.ts';

/** The module of mobile/modules/bitcode-link. */
export const nativeLink = requireNativeModule<LinkPort>('BitcodeLink');
