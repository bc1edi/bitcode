import { BundledImage } from '../BundledImage';
import { useTheme } from '../theme';

const icons = {
  chat: require('./icons/chat.svg'),
  check: require('./icons/check.svg'),
  clock: require('./icons/clock.svg'),
  copy: require('./icons/copy.svg'),
  euro: require('./icons/euro.svg'),
  file: require('./icons/file.svg'),
  fingerprint: require('./icons/fingerprint.svg'),
  key: require('./icons/key.svg'),
  phones: require('./icons/phones.svg'),
  plus: require('./icons/plus.svg'),
  receive: require('./icons/receive.svg'),
  refresh: require('./icons/refresh.svg'),
  restore: require('./icons/restore.svg'),
  send: require('./icons/send.svg'),
  server: require('./icons/server.svg'),
  share: require('./icons/share.svg'),
  shield: require('./icons/shield.svg'),
  testNetwork: require('./icons/test-network.svg'),
  trash: require('./icons/trash.svg'),
  units: require('./icons/units.svg'),
  wallet: require('./icons/wallet.svg'),
  warning: require('./icons/warning.svg'),
};
export type WalletIconName = keyof typeof icons;

export function WalletIcon({ name, size = 22, color }: { name: WalletIconName; size?: number; color?: string }) {
  const theme = useTheme();
  return (
    <BundledImage source={icons[name]} style={{ width: size, height: size }} tintColor={color ?? theme.text} contentFit="contain" accessible={false} />
  );
}
