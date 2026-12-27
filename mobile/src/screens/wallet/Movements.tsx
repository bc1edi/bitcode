import { useState } from 'react';
import { RefreshControl, SectionList, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocale } from '../../i18n';
import { font } from '../../ui/fonts';
import { Screen } from '../../ui/Screen';
import { Heading, Text } from '../../ui/Text';
import { useTheme } from '../../ui/theme';
import { space } from '../../ui/tokens.ts';
import { Alert } from '../../ui/wallet/Alert';
import { groupByDay, longDate, longMoment } from '../../ui/wallet/days.ts';
import { FAILURE_TEXTS } from '../../ui/wallet/failures.ts';
import { MovementRow } from '../../ui/wallet/MovementRow';
import { Hint } from '../../ui/wallet/Paragraph';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { WalletBar } from '../../ui/wallet/WalletScreen';

export type MovementsProps = { onBack(): void; onMovement(id: string): void };

export default function Movements({ onBack, onMovement }: MovementsProps) {
  const t = useWalletText();
  const theme = useTheme();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const { state, refresh, price } = useWallet();
  const [isPulled, setPulled] = useState(false);
  const now = Date.now();
  const pull = async () => {
    setPulled(true);
    await refresh();
    setPulled(false);
  };
  const hasEuro = price !== null && state.movements.some(({ asset }) => asset.id === 'btc');
  return (
    <Screen>
      <WalletBar title={t('movements')} onBack={onBack} />
      <SectionList
        sections={groupByDay(state.movements, now)}
        keyExtractor={(movement) => movement.id}
        stickySectionHeadersEnabled={false}
        refreshControl={<RefreshControl refreshing={isPulled} onRefresh={() => void pull()} colors={[theme.onAccent]} progressBackgroundColor={theme.accent} />}
        renderSectionHeader={({ section }) => (
          <Text variant="small" tone="secondary" accessibilityRole="header" style={styles.day}>
            {section.day === 'earlier' ? longDate(section.at, now, locale) : t(section.day === 'today' ? 'day_today' : 'day_yesterday')}
          </Text>
        )}
        renderItem={({ item, index, section }) => (
          <MovementRow movement={item} timeOnly isFirst={index === 0} isLast={index === section.data.length - 1} onPress={() => onMovement(item.id)} />
        )}
        ListHeaderComponent={state.error ? <Alert icon="warning" title={t('refresh_failed')} body={t(FAILURE_TEXTS[state.error])} /> : undefined}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Heading>{t('empty_title')}</Heading>
          </View>
        }
        ListFooterComponent={
          hasEuro ? (
            <View style={styles.note}>
              <Hint>{price.stale ? t('movements_oldPrice', { time: longMoment(price.at, now, locale) }) : t('movements_price')}</Hint>
            </View>
          ) : undefined
        }
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + space.lg }]}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { flexGrow: 1 },
  day: { fontFamily: font.semibold, paddingHorizontal: space.base + space.xxs, paddingTop: space.base, paddingBottom: space.xs },
  empty: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  note: { paddingTop: space.base },
});
