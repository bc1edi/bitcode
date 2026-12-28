import { useLocale } from '../../i18n';
import { clock, dayOf, longDate } from './days.ts';
import { useWalletText } from './useWalletText';

const MOMENTS = { today: 'at_today', yesterday: 'at_yesterday', earlier: 'at_date' } as const;

/** 'today at 14:32', to be placed inside a sentence. */
export function useWhen(): (time: number) => string {
  const t = useWalletText();
  const locale = useLocale();
  return (time) => {
    const now = Date.now();
    return t(MOMENTS[dayOf(time, now)], { date: longDate(time, now, locale), time: clock(time, locale) });
  };
}
