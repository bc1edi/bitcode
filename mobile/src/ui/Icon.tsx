import { BundledImage } from './BundledImage';
import { useTheme } from './theme';

const icons = {
  address: require('../../assets/icons/address.svg'),
  appearance: require('../../assets/icons/appearance.svg'),
  back: require('../../assets/icons/back.svg'),
  bell: require('../../assets/icons/bell.svg'),
  check: require('../../assets/icons/check.svg'),
  chevronDown: require('../../assets/icons/chevron-down.svg'),
  chevronRight: require('../../assets/icons/chevron-right.svg'),
  close: require('../../assets/icons/close.svg'),
  copy: require('../../assets/icons/copy.svg'),
  folder: require('../../assets/icons/folder.svg'),
  info: require('../../assets/icons/info.svg'),
  issue: require('../../assets/icons/issue.svg'),
  language: require('../../assets/icons/language.svg'),
  lock: require('../../assets/icons/lock.svg'),
  model: require('../../assets/icons/model.svg'),
  plus: require('../../assets/icons/plus.svg'),
  remote: require('../../assets/icons/remote.svg'),
  scan: require('../../assets/icons/scan.svg'),
  search: require('../../assets/icons/search.svg'),
  send: require('../../assets/icons/send.svg'),
  settings: require('../../assets/icons/settings.svg'),
  stop: require('../../assets/icons/stop.svg'),
  unlink: require('../../assets/icons/unlink.svg'),
};
export type IconName = keyof typeof icons;

export function Icon({ name, size = 24, color }: { name: IconName; size?: number; color?: string }) {
  const theme = useTheme();
  return (
    <BundledImage source={icons[name]} style={{ width: size, height: size }} tintColor={color ?? theme.text} contentFit="contain" accessible={false} />
  );
}
