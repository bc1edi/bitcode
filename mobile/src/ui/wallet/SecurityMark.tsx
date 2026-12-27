import { StyleSheet, View } from 'react-native';
import { color } from '../tokens.ts';
import { WalletIcon, type WalletIconName } from './WalletIcon';

/** The lime of Hash, the security Sat, marks what protects the wallet. Actions keep the orange accent. */
export function SecurityMark({ icon, size = 24 }: { icon: WalletIconName; size?: number }) {
  return (
    <View style={[styles.tile, { width: size, height: size, borderRadius: size * 0.3 }]}>
      <WalletIcon name={icon} size={Math.round(size * 0.68)} color={color.onAccent} />
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { alignItems: 'center', justifyContent: 'center', backgroundColor: color.sats.hash },
});
