import type { WalletTextKey } from '../../i18n/wallet.it.ts';
import type { Amount, Movement } from '../../wallet/types.ts';

/** An uncertain send reads the same everywhere and never as sent or failed. */
export function movementState({ state, direction }: Pick<Movement, 'state' | 'direction'>): WalletTextKey {
  if (state === 'pending') return direction === 'in' ? 'state_incoming' : 'state_waiting';
  if (state === 'confirmed') return 'state_done';
  return state === 'failed' ? 'state_failed' : 'state_uncertain';
}

/** What left or entered the wallet. A reserve stays in it, so only its fee did. */
export function amountMoved({ kind, amount, feeSats }: Movement): Amount {
  return kind === 'reserve' ? (feeSats ?? '0') : amount;
}

/** The newest token movement that the encrypted copy does not hold. */
export function missingFromBackup(movements: Movement[], madeAt: number | null): Movement | null {
  const missing = movements.filter(({ asset, at }) => asset.id !== 'btc' && (madeAt === null || at > madeAt));
  return missing.reduce<Movement | null>((newest, movement) => (!newest || movement.at > newest.at ? movement : newest), null);
}
