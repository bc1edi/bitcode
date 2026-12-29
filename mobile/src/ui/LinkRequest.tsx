import { usePathname, useRouter } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useBitcode } from '../core/context';
import { linkInbox, nextStep } from '../core/deepLinks.ts';
import type { LinkNotice, LinkStep, ReceivedLink } from '../core/deepLinks.ts';
import { useText } from '../i18n';
import type { TextKey } from '../i18n';
import { Button } from './Button';
import { chooseTab } from './chosenTab';
import { Confirm, Dialog } from './Dialog';

const NOTICES: Record<LinkNotice, [title: TextKey, body: TextKey]> = {
  refused: ['deep_refused', 'deep_refusedBody'],
  newer_version: ['pair_version', 'pair_versionBody'],
  chat_missing: ['deep_noChat', 'deep_noChatBody'],
  already_linked: ['deep_linked', 'deep_linkedBody'],
  busy: ['deep_busy', 'deep_busyBody'],
};

function subscribeToAppState(listener: () => void) {
  const subscription = AppState.addEventListener('change', listener);
  return () => subscription.remove();
}
const isInFront = () => AppState.currentState === 'active';

type Question = Extract<LinkStep, { kind: 'notice' | 'ask_pairing' }>;

/** Opens the screen a link asks for, once the app is unlocked. Linking a computer is asked first. */
export function LinkRequest({ canReview }: { canReview: boolean }) {
  const t = useText();
  const router = useRouter();
  const path = usePathname();
  const { state, actions } = useBitcode();
  const received = useSyncExternalStore(linkInbox.subscribe, linkInbox.waiting);
  // On the way back to the front the link arrives before the lock: only then does the state tell the truth.
  const isActive = useSyncExternalStore(subscribeToAppState, isInFront);
  const isOpen = state.ready && !state.locked && isActive;
  const { linked, chats } = state;
  const refreshing = useRef<ReceivedLink | null>(null);
  const [refreshed, setRefreshed] = useState<ReceivedLink | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);

  useEffect(() => {
    if (!received || !isOpen) return;
    const step = nextStep(received, { path, isLinked: linked, canReview, knowsChat: (chatId) => chats.some((chat) => chat.chatId === chatId) });
    // The chat may be newer than the saved list, which is read again once before giving up.
    if (step.kind === 'notice' && step.notice === 'chat_missing' && linked && refreshed !== received) {
      if (refreshing.current === received) return;
      refreshing.current = received;
      void actions.refresh().finally(() => setRefreshed(received));
      return;
    }
    linkInbox.clear();
    setQuestion(step.kind === 'notice' || step.kind === 'ask_pairing' ? step : null);
    if (step.kind === 'open_chat') router.push({ pathname: '/chat/[chatId]', params: { chatId: step.chatId } });
    if (step.kind === 'open_review') router.push('/wallet/proposal');
    if (step.kind === 'open_wallet') {
      chooseTab('wallet');
      if (path !== '/') router.dismissTo('/');
    }
  }, [received, isOpen, path, linked, canReview, chats, refreshed, actions, router]);

  if (!question || state.locked) return null;
  const close = () => setQuestion(null);
  if (question.kind === 'notice') {
    const [title, body] = NOTICES[question.notice];
    return <Dialog title={t(title)} body={t(body)} onClose={close} actions={<Button variant="text" label={t('close')} onPress={close} />} />;
  }
  const pair = () => {
    close();
    void actions.pair(question.qrText);
    router.push('/pairing');
  };
  return <Confirm title={t('deep_pair')} body={t('deep_pairBody', { host: question.hosts.join(', ') })} confirmLabel={t('deep_pairConfirm')} onConfirm={pair} onClose={close} />;
}
