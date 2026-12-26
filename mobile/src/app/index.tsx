import { useIsFocused, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useBitcode } from '../core/context';
import Chats from '../screens/Chats';
import Wallet from '../screens/wallet/Wallet';
import Welcome from '../screens/Welcome';
import { TabScreen, type Tab } from '../ui/TabBar';

/** The tab the user chose, kept outside React for the activity that replaces a recreated one. */
let chosenTab: Tab | null = null;

export default function Index() {
  const { state } = useBitcode();
  const router = useRouter();
  const isFocused = useIsFocused();
  const [chosen, setChosen] = useState(chosenTab);
  // The welcome screen also says why the computer is gone.
  const isChatFirst = state.linked || state.removedByComputer || state.eraseIncomplete;
  const tab = chosen ?? (isChatFirst ? 'chat' : 'wallet');
  const select = (next: Tab) => {
    chosenTab = next;
    setChosen(next);
  };
  return (
    <TabScreen current={tab} onSelect={select}>
      {/* Hidden, not unmounted, so the list keeps its place and its search. */}
      <View style={tab === 'chat' ? styles.shown : styles.hidden}>
        {state.linked ? (
          <Chats
            isOnTop={isFocused && tab === 'chat'}
            onOpenChat={(chatId) => router.push({ pathname: '/chat/[chatId]', params: { chatId } })}
            onNewChat={() => router.push('/new')}
            onSettings={() => router.push('/settings')}
          />
        ) : (
          <Welcome onScan={() => router.push('/scan')} />
        )}
      </View>
      <View style={tab === 'wallet' ? styles.shown : styles.hidden}>
        <Wallet
          isOpen={tab === 'wallet'}
          onCreate={() => router.push({ pathname: '/wallet/servers', params: { purpose: 'create' } })}
          onRestore={() => router.push({ pathname: '/wallet/servers', params: { purpose: 'restore' } })}
          onServers={() => router.push('/wallet/servers')}
          onReceive={() => router.push('/wallet/receive')}
          onSend={() => router.push('/wallet/send')}
          onMovements={() => router.push('/wallet/movements')}
          onMovement={(id) => router.push({ pathname: '/wallet/movement/[id]', params: { id } })}
          onBackup={() => router.push('/wallet/backup')}
          onSettings={() => router.push('/wallet/settings')}
        />
      </View>
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  shown: { flex: 1 },
  hidden: { display: 'none' },
});
