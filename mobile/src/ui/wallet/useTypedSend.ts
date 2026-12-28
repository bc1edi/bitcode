import type { SendState } from '../../wallet/controller.ts';
import { useWallet } from './WalletProvider';

const NOTHING: { send: SendState; sendError: null } = { send: { step: 'idle' }, sendError: null };

/** The payment typed by the user. The one of a proposal uses the same engine and has its own screen. */
export function useTypedSend() {
  const { send, sendError, sendOwner } = useWallet().state;
  return sendOwner === null ? { send, sendError } : NOTHING;
}
