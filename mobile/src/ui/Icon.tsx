import { Image } from 'expo-image';
import { useTheme } from './theme';

const icons = {
  back: require('../../assets/icons/back.svg'),
  check: require('../../assets/icons/check.svg'),
  chevronDown: require('../../assets/icons/chevron-down.svg'),
  close: require('../../assets/icons/close.svg'),
  copy: require('../../assets/icons/copy.svg'),
  issue: require('../../assets/icons/issue.svg'),
  plus: require('../../assets/icons/plus.svg'),
  remote: require('../../assets/icons/remote.svg'),
  scan: require('../../assets/icons/scan.svg'),
  search: require('../../assets/icons/search.svg'),
  send: require('../../assets/icons/send.svg'),
  settings: require('../../assets/icons/settings.svg'),
  stop: require('../../assets/icons/stop.svg'),
};
export type IconName = keyof typeof icons;

export function Icon({ name, size = 24, color }: { name: IconName; size?: number; color?: string }) {
  const theme = useTheme();
  return (
    <Image source={icons[name]} style={{ width: size, height: size }} tintColor={color ?? theme.text} contentFit="contain" accessible={false} />
  );
}
