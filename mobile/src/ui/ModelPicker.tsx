import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, SectionList, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBitcode } from '../core/context';
import { modelName, providerName, searchModels, usedModel } from '../core/models.ts';
import type { ChatOptions, Model } from '../core/types';
import { failureText, useText } from '../i18n';
import { Button } from './Button';
import { Card } from './Card';
import { Choice } from './Choice';
import { font } from './fonts';
import { useReducedMotion } from './motion';
import { Problem } from './Problem';
import { AppBar, Screen } from './Screen';
import { SearchField } from './SearchField';
import { Text } from './Text';
import { useTheme } from './theme';
import { radii, space } from './tokens.ts';

/** With more models than these the list gets a search. */
const SHORT_LIST = 12;

type ModelPickerProps = { options: ChatOptions; onSelect: (model: string | null) => void; onClose: () => void };
type Section = { place: Model['place']; data: Model[] };

/** The models the computer can use now. Those in the cloud are there only when their key is saved on the computer. */
export function ModelPicker({ options, onSelect, onClose }: ModelPickerProps) {
  const t = useText();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const isReduced = useReducedMotion();
  const { state, actions } = useBitcode();
  const [query, setQuery] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const { models: list } = state;

  const load = async () => {
    setProblem(null);
    const result = await actions.loadModels();
    if (!result.ok) setProblem(failureText(t, result.failure));
  };
  useEffect(() => void load(), []);

  const isLong = (list?.models.length ?? 0) > SHORT_LIST;
  const sections = useMemo<Section[]>(() => {
    const found = searchModels(list?.models ?? [], isLong ? query : '');
    return (['computer', 'cloud'] as const).map((place) => ({ place, data: found.filter((model) => model.place === place) })).filter(({ data }) => data.length > 0);
  }, [list, query, isLong]);

  const results = useRef<SectionList<Model, Section>>(null);
  const search = (next: string) => {
    setQuery(next);
    results.current?.getScrollResponder()?.scrollTo({ y: 0, animated: false });
  };
  const choose = (model: string | null) => {
    onSelect(model);
    onClose();
  };
  const computer = usedModel(list, { ...options, model: null });
  const isListed = !list || list.models.some(({ id }) => id === options.model);
  // In a long list the choice in use could be far from the start.
  const isShownFirst = options.model !== null && (!isListed || isLong);
  const cloudNote = (
    <Text variant="small" tone="secondary" style={styles.note}>
      {t('model_cloudNote')}
    </Text>
  );
  const hasCloud = sections.some(({ place }) => place === 'cloud');

  const header = (
    <>
      <Problem text={problem} style={styles.note} />
      {problem ? <Button variant="text" label={t('retry')} onPress={() => void load()} style={styles.retry} /> : null}
      {query ? null : (
        <Card group>
          <Choice
            label={t('model_asComputer')}
            detail={computer ? t(computer.place === 'cloud' ? 'model_nowCloud' : 'model_now', { model: modelName(computer.id) }) : undefined}
            selected={options.model === null}
            onPress={() => choose(null)}
          />
          {isShownFirst ? <Choice label={modelName(options.model ?? '')} detail={isListed ? providerName(options.model ?? '') : t('model_notListed')} selected onPress={onClose} /> : null}
        </Card>
      )}
    </>
  );
  const empty = list ? (
    <Text tone="secondary" accessibilityLiveRegion="polite" style={styles.note}>
      {t(query ? 'model_notFound' : 'model_none')}
    </Text>
  ) : problem ? undefined : (
    <View accessible accessibilityLiveRegion="polite" accessibilityLabel={t('model_loading')} style={styles.loading}>
      <ActivityIndicator color={theme.secondary} />
      <Text tone="secondary">{t('model_loading')}</Text>
    </View>
  );

  return (
    <Modal statusBarTranslucent navigationBarTranslucent animationType={isReduced ? 'none' : 'slide'} onRequestClose={query ? () => setQuery('') : onClose}>
      <Screen>
        <AppBar title={t('model')} onBack={onClose} />
        <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top} style={styles.fill}>
          {isLong ? (
            <View style={styles.search}>
              <SearchField label={t('model_search')} value={query} onChange={search} takesBack={false} />
            </View>
          ) : null}
          <SectionList
            ref={results}
            keyboardDismissMode="on-drag"
            sections={sections}
            keyExtractor={({ id }) => id}
            keyboardShouldPersistTaps="handled"
            stickySectionHeadersEnabled={false}
            initialNumToRender={16}
            contentContainerStyle={{ paddingBottom: insets.bottom + space.xl }}
            ListHeaderComponent={header}
            ListEmptyComponent={empty}
            ListFooterComponent={
              <>
                {hasCloud && !isLong ? cloudNote : null}
                {list?.truncated ? (
                  <Text variant="small" tone="secondary" style={styles.note}>
                    {t('model_truncated')}
                  </Text>
                ) : null}
              </>
            }
            renderSectionHeader={({ section: { place } }) => (
              <View>
                <Text variant="small" tone="secondary" accessibilityRole="header" style={styles.title}>
                  {t(place === 'cloud' ? 'model_cloud' : 'model_computer')}
                </Text>
                {/* In a long list a note at the end would not be seen before choosing. */}
                {place === 'cloud' && isLong ? <View style={styles.above}>{cloudNote}</View> : null}
              </View>
            )}
            renderItem={({ item, index, section }) => (
              <Row isFirst={index === 0} isLast={index === section.data.length - 1}>
                <Choice label={modelName(item.id)} detail={providerName(item.id)} selected={item.id === options.model} onPress={() => choose(item.id)} />
              </Row>
            )}
          />
        </KeyboardAvoidingView>
      </Screen>
    </Modal>
  );
}

/** One row of a card drawn by a list, which cannot put its rows inside a common box. */
function Row({ isFirst, isLast, children }: { isFirst: boolean; isLast: boolean; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.row, { backgroundColor: theme.raised, borderColor: theme.line }, isFirst && styles.first, isLast && styles.last]}>
      {isFirst ? null : <View style={[styles.divider, { backgroundColor: theme.line }]} />}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  search: { flexDirection: 'row', paddingHorizontal: space.base, paddingTop: space.xs },
  note: { paddingHorizontal: space.base + space.xxs, paddingTop: space.base },
  above: { marginTop: -space.base, paddingBottom: space.xs },
  retry: { alignSelf: 'flex-start', marginLeft: space.xs },
  loading: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.lg },
  title: { fontFamily: font.semibold, paddingHorizontal: space.base + space.xxs, paddingTop: space.base, paddingBottom: space.xs },
  row: { marginHorizontal: space.base, borderLeftWidth: 1, borderRightWidth: 1, overflow: 'hidden' },
  first: { borderTopWidth: 1, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl },
  last: { borderBottomWidth: 1, borderBottomLeftRadius: radii.xl, borderBottomRightRadius: radii.xl },
  divider: { height: 1, marginLeft: space.base + 22 + space.sm },
});
