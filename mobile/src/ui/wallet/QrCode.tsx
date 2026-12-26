import { useMemo } from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';
import { color, radii } from '../tokens.ts';
import { qrRects } from './qr.ts';

/** Empty modules that a scanner needs around the code. */
const QUIET_ZONE = 4;

/** Dark on white in both themes: many scanners do not read a light code on a dark ground. */
export function QrCode({ text, size, label }: { text: string; size: number; label: string }) {
  const code = useMemo(() => qrRects(text), [text]);
  // Whole pixels, or thin lines appear between one module and the next.
  const module = Math.max(1, Math.floor(PixelRatio.getPixelSizeForLayoutSize(size) / (code.size + QUIET_ZONE * 2))) / PixelRatio.get();
  const side = module * code.size;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={[styles.paper, { padding: module * QUIET_ZONE }]}>
      <View style={{ width: side, height: side }}>
        {code.rects.map(({ x, y, width, height }) => (
          <View key={`${x}:${y}`} style={[styles.dark, { left: x * module, top: y * module, width: width * module, height: height * module }]} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  paper: { alignSelf: 'center', backgroundColor: color.light.card, borderRadius: radii.lg },
  dark: { position: 'absolute', backgroundColor: color.onAccent },
});
