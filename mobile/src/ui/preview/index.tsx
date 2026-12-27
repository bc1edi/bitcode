/**
 * Gallery of the screens with invented data. Nothing in the app imports it: to open it, point "main" of package.json
 * at src/ui/preview/index.tsx without committing the change. Then choose a scene from the list or with
 * adb shell am start -a android.intent.action.VIEW -d "bitcode://preview?scene=chat\&language=it\&theme=dark"
 */
import { registerRootComponent } from 'expo';
import { useLinkingURL } from 'expo-linking';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BitcodeContext } from '../../core/context';
import type { Bitcode, BitcodeState, OpenChat, Result } from '../../core/types';
import Chat from '../../screens/Chat';
import Chats from '../../screens/Chats';
import Lock from '../../screens/Lock';
import NewChat from '../../screens/NewChat';
import Pairing from '../../screens/Pairing';
import Scan from '../../screens/Scan';
import Settings from '../../screens/Settings';
import Welcome from '../../screens/Welcome';
import { Button } from '../Button';
import { Screen } from '../Screen';
import { useAnnouncements } from '../useAnnouncements';
import { LONG_ANSWER, models } from './data';
import { baseState, scenes, type SceneName } from './scenes';

const ok: Result = { ok: true, value: undefined };
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const STREAM_STEP = 40;
const STREAM_MS = 80;

function Gallery() {
  const url = useLinkingURL();
  const [scene, setScene] = useState<SceneName | null>(null);
  const [state, setState] = useState<BitcodeState>(baseState);
  const stream = useRef<ReturnType<typeof setInterval>>(undefined);

  const change = (next: Partial<BitcodeState>) => setState((current) => ({ ...current, ...next }));
  const changeChat = (next: (open: OpenChat) => Partial<OpenChat>) =>
    setState((current) => (current.openChat ? { ...current, openChat: { ...current.openChat, ...next(current.openChat) } } : current));
  const open = (name: SceneName | null, settings: Partial<BitcodeState['settings']> = {}) => {
    clearInterval(stream.current);
    setScene(name);
    setState((current) => {
      const next = { ...baseState, ...(name ? scenes[name].state : null) };
      return { ...next, settings: { ...next.settings, theme: current.settings.theme, language: current.settings.language, ...settings } };
    });
    if (name !== 'chatStreaming') return;
    let length = 0;
    stream.current = setInterval(() => {
      length += STREAM_STEP;
      if (length < LONG_ANSWER.length) return changeChat(() => ({ partial: { runId: 'r1', text: LONG_ANSWER.slice(0, length), truncated: false } }));
      clearInterval(stream.current);
      changeChat(({ chat, messages }) => ({ partial: null, chat: { ...chat, state: 'idle', runId: null }, messages: [...messages, { role: 'assistant', text: LONG_ANSWER, truncated: false }] }));
    }, STREAM_MS);
  };

  const opener = useRef(open);
  opener.current = open;
  useEffect(() => {
    if (!url) return;
    const values = Object.fromEntries((url.split('?')[1] ?? '').split('&').map((pair) => pair.split('=')));
    const name = values.scene in scenes ? (values.scene as SceneName) : null;
    opener.current(name, { language: values.language ?? 'system', theme: values.theme ?? 'system' });
  }, [url]);

  const actions = useMemo<Bitcode['actions']>(
    () => ({
      pair: async () => change({ pairing: { step: 'requesting' } }),
      cancelPairing: async () => change({ pairing: { step: 'idle' } }),
      unlink: async () => {
        await wait(600);
        opener.current('welcome');
        return ok;
      },
      setHost: async () => {
        await wait(600);
        return { ok: false, failure: { code: 'UNREACHABLE', retryAfterMs: null } };
      },
      reconnect: () => change({ link: { ...baseState.link, phase: 'connecting' } }),
      refresh: async () => {
        await wait(800);
        return ok;
      },
      openChat: async () => undefined,
      closeChat: () => undefined,
      createChat: async () => {
        await wait(600);
        return { ok: false, failure: { code: 'OUTCOME_UNKNOWN', retryAfterMs: null } };
      },
      setChatOptions: async (_chatId, options) => {
        await wait(500);
        changeChat(({ chat }) => ({ chat: { ...chat, ...options } }));
        return ok;
      },
      loadModels: async () => {
        await wait(500);
        setState((current) => ({ ...current, models: current.models ?? models }));
        return ok;
      },
      setDraft: (chatId, text) => change({ drafts: { [chatId]: text } }),
      send: async (_chatId, text) => {
        change({ drafts: {} });
        changeChat(({ queue }) => ({ queue: [...queue, { requestId: String(Date.now()), text, createdAt: Date.now(), state: 'waiting', stop: null, canDelete: true }] }));
        return ok;
      },
      resend: async () => ({ ok: false, failure: { code: 'RUN_UNAVAILABLE', retryAfterMs: null } }),
      deleteQueued: async (_chatId, requestId) => changeChat(({ queue }) => ({ queue: queue.filter((message) => message.requestId !== requestId) })),
      stop: async () => {
        await wait(900);
        return { ok: true, value: 'stopping' };
      },
      updateSettings: async (next) => {
        setState((current) => ({ ...current, settings: { ...current.settings, ...next } }));
        return ok;
      },
      setHasWallet: () => undefined,
      unlock: async () => {
        await wait(600);
        return false;
      },
    }),
    [],
  );

  return (
    <SafeAreaProvider>
      <BitcodeContext value={{ state, actions }}>
        <Announcer />
        {scene ? <Scene key={scene} name={scene} open={open} /> : <Index open={open} />}
      </BitcodeContext>
    </SafeAreaProvider>
  );
}

function Announcer() {
  useAnnouncements();
  return null;
}

type Open = (name: SceneName | null) => void;

function Index({ open }: { open: Open }) {
  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 8 }}>
        {(Object.keys(scenes) as SceneName[]).map((name) => (
          <Button key={name} label={name} onPress={() => open(name)} />
        ))}
      </ScrollView>
    </Screen>
  );
}

function Scene({ name, open }: { name: SceneName; open: Open }) {
  const leave = () => open(null);
  switch (scenes[name].screen) {
    case 'welcome':
      return <Welcome onScan={() => open('scan')} />;
    case 'scan':
      return <Scan onBack={leave} onPairing={() => open('pairing')} />;
    case 'pairing':
      return <Pairing onBack={leave} onScanAgain={() => open('scan')} />;
    case 'chats':
      return <Chats isOnTop onOpenChat={() => open('chat')} onNewChat={() => open('newChat')} onSettings={() => open('settings')} />;
    case 'chat':
      return <Chat onBack={leave} />;
    case 'newChat':
      return <NewChat onBack={leave} onCreated={() => open('chatEmpty')} />;
    case 'settings':
      return <Settings onBack={leave} />;
    case 'lock':
      return <Lock />;
  }
}

registerRootComponent(Gallery);
