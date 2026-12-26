import { requireNativeModule } from 'expo';
import { createWalletEngine, type NativeWallet } from './src/walletEngine.ts';

export type { NativeWalletEngine, NativeWalletStatus, ReserveReview } from './src/walletEngine.ts';

export const walletEngine = createWalletEngine(requireNativeModule<NativeWallet>('BitcodeWallet'));
