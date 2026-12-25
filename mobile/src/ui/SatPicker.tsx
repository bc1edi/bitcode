import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { SatId } from '../core/types';
import { useText, type TextKey } from '../i18n';
import { ChatFace, SAT_NAMES } from './Brand';
import { Card } from './Card';
import { font } from './fonts';
import { Text } from './Text';
import { useTheme } from './theme';
import { radii, space } from './tokens.ts';

const WHO: readonly (SatId | null)[] = [null, 'node', 'script', 'hash', 'merkle'];
const ROLES: Record<SatId | 'bitcode', TextKey> = { bitcode: 'sat_bitcode', node: 'sat_node', script: 'sat_script', hash: 'sat_hash', merkle: 'sat_merkle' };

export const whoName = (sat: SatId | null) => (sat ? SAT_NAMES[sat] : 'bitcode');

type SatPickerProps = { title?: string; selected: SatId | null; onSelect: (sat: SatId | null) => void; disabled?: boolean };

export function SatPicker({ title, selected, onSelect, disabled = false }: SatPickerProps) {
  const t = useText();
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const role = (sat: SatId | null) => t(ROLES[sat ?? 'bitcode']);
  return (
    <Card title={title} group>
      <View>
        <View style={styles.faces}>
          {WHO.map((sat) => {
            const isSelected = sat === selected;
            return (
              <Pressable
                key={whoName(sat)}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected, disabled }}
                accessibilityLabel={`${whoName(sat)}. ${role(sat)}`}
                disabled={disabled}
                onPress={() => onSelect(sat)}
                style={[styles.choice, { minWidth: CHOICE * Math.min(fontScale, 1.6) }, disabled && !isSelected && styles.off]}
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

const CHOICE = 60;
const FACE = 58;

const styles = StyleSheet.create({
  faces: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-evenly', paddingHorizontal: space.xxs, paddingVertical: space.sm, rowGap: space.xs },
  choice: { alignItems: 'center', gap: space.xxs },
  off: { opacity: 0.45 },
  face: { width: FACE, height: FACE, borderRadius: radii.xl, borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  name: { fontFamily: font.semibold },
  role: { borderTopWidth: 1, paddingHorizontal: space.base, paddingVertical: space.sm },
});
