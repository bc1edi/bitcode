import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { SatId } from '../core/types';
import { useText, type TextKey } from '../i18n';
import { ChatFace, SAT_NAMES } from './Brand';
import { Card } from './Card';
import { font } from './fonts';
import { MAX_WIDTH } from './Screen';
import { Text } from './Text';
import { useTheme } from './theme';
import { radii, space } from './tokens.ts';

const SATS: readonly SatId[] = ['node', 'script', 'hash', 'merkle'];
const WHO: readonly (SatId | null)[] = [null, ...SATS];
const ROLES: Record<SatId | 'bitcode', TextKey> = { bitcode: 'sat_bitcode', node: 'sat_node', script: 'sat_script', hash: 'sat_hash', merkle: 'sat_merkle' };

export const whoName = (sat: SatId | null) => (sat ? SAT_NAMES[sat] : 'bitcode');

type SatPickerProps = { title?: string; selected: SatId | null; onSelect: (sat: SatId | null) => void; disabled?: boolean; isSatOnly?: boolean };

export function SatPicker({ title, selected, onSelect, disabled = false, isSatOnly = false }: SatPickerProps) {
  const t = useText();
  const theme = useTheme();
  const { fontScale, width } = useWindowDimensions();
  const choices = isSatOnly ? SATS : WHO;
  const isOneRow = (Math.min(width, MAX_WIDTH) - EDGES) / choices.length >= LONGEST_NAME * fontScale;
  const role = (sat: SatId | null) => t(ROLES[sat ?? 'bitcode']);
  return (
    <Card title={title} group>
      <View>
        <View style={styles.faces}>
          {choices.map((sat) => {
            const isSelected = sat === selected;
            return (
              <Pressable
                key={whoName(sat)}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected, disabled }}
                accessibilityLabel={`${whoName(sat)}. ${role(sat)}`}
                disabled={disabled}
                onPress={() => onSelect(sat)}
                style={[styles.choice, { width: isOneRow ? `${100 / choices.length}%` : '33%' }, disabled && !isSelected && styles.off]}
              >
                <View style={[styles.face, isSelected && { borderColor: theme.accent, backgroundColor: theme.accentSoft }]}>
                  <ChatFace sat={sat} size={42} />
                </View>
                <Text variant="small" tone={isSelected ? 'text' : 'secondary'} style={isSelected ? styles.name : undefined}>
                  {whoName(sat)}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <View importantForAccessibility="no-hide-descendants" style={[styles.role, { borderColor: theme.line }]}>
          <Text variant="small" tone="secondary">
            {role(selected)}
          </Text>
        </View>
      </View>
    </Card>
  );
}

const LONGEST_NAME = 50;
/** Between the screen and the faces, on both sides. */
const EDGES = 2 * (space.base + 1 + space.xxs);
const FACE = 58;

const styles = StyleSheet.create({
  faces: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', paddingHorizontal: space.xxs, paddingVertical: space.sm, rowGap: space.xs },
  choice: { alignItems: 'center', gap: space.xxs },
  off: { opacity: 0.45 },
  face: { width: FACE, height: FACE, borderRadius: radii.xl, borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  name: { fontFamily: font.semibold },
  role: { borderTopWidth: 1, paddingHorizontal: space.base, paddingVertical: space.sm },
});
