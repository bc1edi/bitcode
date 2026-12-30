import { useIsFocused, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useBitcode } from '../core/context';
import Chats from '../screens/Chats';
import Wallet from '../screens/wallet/Wallet';
import Welcome from '../screens/Welcome';
import { chooseTab, useChosenTab } from '../ui/chosenTab';
import { TabScreen } from '../ui/TabBar';

export default function Index() {
  const { state } = useBitcode();
  const router = useRouter();
  const isFocused = useIsFocused();
  const chosen = useChosenTab();
  // The welcome screen also says why the computer is gone.
  const isChatFirst = state.linked || state.removedByComputer || state.eraseIncomplete;
  const tab = chosen ?? (isChatFirst ? 'chat' : 'wallet');
  return (
    <TabScreen current={tab} onSelect={chooseTab}>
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
          onAsset={(id) => router.push({ pathname: '/wallet/asset/[id]', params: { id } })}
          onReceive={() => router.push('/wallet/receive')}
          onSend={() => router.push('/wallet/send')}
          onMovements={() => router.push('/wallet/movements')}
          onMovement={(id) => router.push({ pathname: '/wallet/movement/[id]', params: { id } })}
          onBackup={() => router.push('/wallet/backup')}
          onProposal={() => router.push('/wallet/proposal')}
          onReserve={() => router.push('/wallet/reserve')}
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
