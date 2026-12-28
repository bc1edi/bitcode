import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler } from 'react-native';
import { useLocale } from '../../i18n';
import { withDestination, type SendDraft } from '../../ui/wallet/sendDraft.ts';
import { BITCOIN } from '../../ui/wallet/bitcoin.ts';
import { offeredTokens } from '../../ui/wallet/ownedTokens.ts';
import { useTypedSend } from '../../ui/wallet/useTypedSend';
import { useWallet } from '../../ui/wallet/WalletProvider';
import type { SendRequest } from '../../wallet/types.ts';
import Reserve from './Reserve';
import Review from './Review';
import ScanDestination from './ScanDestination';
import SendForm from './SendForm';
import Sent from './Sent';
import Uncertain from './Uncertain';

export type SendProps = { isOnTop: boolean; onBack(): void; onMovement(id: string): void };

/** One route for the whole payment: the step comes from the controller, so no route can show an outdated one. */
export default function Send({ isOnTop, onBack, onMovement }: SendProps) {
  const locale = useLocale();
  const { state, controller, preferences, testToken } = useWallet();
  const { send, sendError } = useTypedSend();
  const [draft, setDraft] = useState<SendDraft>({ asset: BITCOIN, destination: '', note: null, amount: '', feeRate: 'normal' });
  const [isScanning, setScanning] = useState(false);
  const request = useRef<SendRequest | null>(null);
  const { step } = send;
  const isOver = step === 'sent' || step === 'uncertain';
  const isSigning = step === 'confirming' || (step === 'reserve' && send.isConfirming);

  const leave = useCallback(() => {
    controller.dismiss();
    onBack();
  }, [controller, onBack]);

  useEffect(
    () => () => {
      controller.discard();
      // An uncertain send stays: only its own screen closes it.
      if (controller.getState().send.step === 'sent') controller.dismiss();
    },
    [controller],
  );

  useEffect(() => {
    const isInside = isScanning || step === 'review' || step === 'reserve' || isSigning || isOver;
    if (!isInside || !isOnTop) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (isSigning) return true;
      if (isOver) leave();
      else if (step === 'review' || step === 'reserve') controller.discard();
      else setScanning(false);
      return true;
    });
    return () => subscription.remove();
  }, [isOnTop, isScanning, step, isSigning, isOver, leave, controller]);

  const change = (next: Partial<SendDraft>) => {
    setDraft((known) => ({ ...known, ...next }));
    if (sendError) controller.dismiss();
  };
  const changeDestination = (text: string) =>
    change(withDestination(draft, text, { bitcoin: BITCOIN, token: offeredTokens(state.balances, testToken)[0] ?? testToken, unit: preferences.unit, language: locale }));
  const prepare = (next: SendRequest) => {
    request.current = next;
    void controller.prepare(next);
  };
  const openMovement = (id: string) => {
    controller.dismiss();
    onMovement(id);
  };

  switch (send.step) {
    case 'review':
    case 'confirming':
      return (
        <Review
          review={send.review}
          isConfirming={send.step === 'confirming'}
          onConfirm={() => void controller.confirm()}
          onCancel={() => controller.discard()}
          onRenew={() => (request.current ? prepare(request.current) : controller.discard())}
        />
      );
    case 'reserve':
      return (
        <Reserve
          review={send.review}
          isConfirming={send.isConfirming}
          onConfirm={() => void controller.confirmReserve()}
          onCancel={() => controller.discard()}
          onRenew={() => void controller.prepareReserve(draft.feeRate)}
        />
      );
    case 'sent':
      return <Sent review={send.review} txid={send.txid} onWallet={leave} onMovement={openMovement} />;
    case 'uncertain':
      return <Uncertain payment={send.review} txid={send.txid} onWallet={leave} onMovement={openMovement} />;
    default:
      if (isScanning) {
        return (
          <ScanDestination
            onBack={() => setScanning(false)}
            onText={(text) => {
              setScanning(false);
              changeDestination(text);
            }}
          />
        );
      }
      return (
        <SendForm
          draft={draft}
          isPreparing={send.step === 'preparing'}
          onChange={change}
          onDestination={changeDestination}
          onScan={() => setScanning(true)}
          onReview={prepare}
          onReserve={() => void controller.prepareReserve(draft.feeRate)}
          onBack={onBack}
        />
      );
  }
}
