import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { AssetInfo } from '../../wallet/types.ts';
import { ChatFace } from '../Brand';
import { TOUCH } from '../Button';
import { Text } from '../Text';
import { useTheme } from '../theme';
import { color, radii, space } from '../tokens.ts';
import { Alert } from './Alert';
import { CodeFact, Fact } from './Facts';
import { TokenPanel } from './TokenPanel';
import { useTokens } from './useTokens';
import { useWalletText } from './useWalletText';

/**
 * Tiny inline verification badge placed before a token name/ticker.
 * Verified: micro lime Hash Sat face. Unverified: micro neutral "?" circle.
 * Opens TokenPanel (notes + contract ID proof) on tap.
 */
export function InlineVerifiedMark({ asset, size = 12 }: { asset: AssetInfo; size?: number }) {
  const theme = useTheme();
  const tokens = useTokens();
  const [isOpen, setOpen] = useState(false);
  const label = tokens.verifyText(asset);
  const isVerified = Boolean(tokens.verification(asset));
  const dotSize = size + 1;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label} ${tokens.ticker(asset)} ${asset.id}`}
        hitSlop={12}
        onPress={(event) => {
          event.stopPropagation?.();
          setOpen(true);
        }}
        style={styles.inline}
      >
        {isVerified ? (
          <ChatFace sat="hash" size={size} />
        ) : (
          <View style={[styles.unverifiedDot, { width: dotSize, height: dotSize, borderRadius: dotSize / 2, backgroundColor: theme.lineStrong }]}>
            <Text allowFontScaling={false} style={[styles.unverifiedQ, { color: theme.text }]}>
              ?
            </Text>
          </View>
        )}
      </Pressable>
      {isOpen ? <TokenPanel asset={asset} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** Opens the check of a token. Its text says how far the token is verified. */
export function VerifyButton({ asset }: { asset: AssetInfo }) {
  const theme = useTheme();
  const tokens = useTokens();
  const [isOpen, setOpen] = useState(false);
  const label = tokens.verifyText(asset);
  return (
    <View style={styles.clip}>
      <Pressable
        accessibilityRole="button"
        // The ID keeps two buttons apart.
        accessibilityLabel={`${label} ${tokens.ticker(asset)} ${asset.id}`}
        onPress={() => setOpen(true)}
        android_ripple={{ color: theme.lineStrong }}
        style={[styles.button, { backgroundColor: theme.raised }]}
      >
        <ChatFace sat="hash" size={24} />
        <Text variant="strong" style={styles.shrink}>
          {label}
        </Text>
      </Pressable>
      {isOpen ? <TokenPanel asset={asset} onClose={() => setOpen(false)} /> : null}
    </View>
  );
}

/** What to know about a token before receiving or sending it. It never stops the user. */
export function TokenNotices({ asset }: { asset: AssetInfo }) {
  const t = useWalletText();
  const tokens = useTokens();
  const imitation = tokens.imitation(asset);
  return (
    <>
      {imitation ? <Alert icon="warning" title={imitation} body={t('lookalikeBody')} /> : null}
      {tokens.verification(asset) ? null : <Alert icon="shield" title={t('unverifiedTitle')} body={t('unverifiedBody')} />}
      <View style={styles.side}>
        <VerifyButton asset={asset} />
      </View>
    </>
  );
}

/** Rows of a group: the name with its verification, and the ID that really tells which token it is. */
export function TokenFact({ asset }: { asset: AssetInfo }) {
  return <Fact label={useWalletText()('tokenToPay')} value={useTokens().displayName(asset)} />;
}

export function TokenIdFact({ asset }: { asset: AssetInfo }) {
  return <CodeFact label={useWalletText()('tk_id')} code={asset.id} />;
}

const styles = StyleSheet.create({
  inline: { alignItems: 'center', justifyContent: 'center', marginRight: 5 },
  unverifiedDot: { alignItems: 'center', justifyContent: 'center' },
  unverifiedQ: { fontSize: 9, lineHeight: 11, fontWeight: '600' },
  clip: { alignSelf: 'flex-start', borderRadius: radii.xl, overflow: 'hidden' },
  button: {
    minHeight: TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingLeft: space.sm,
    paddingRight: space.base,
    paddingVertical: space.xs,
    borderWidth: 1.5,
    borderRadius: radii.xl,
    /** Lime marks what is about security, as on Desktop. */
    borderColor: color.sats.hash,
  },
  shrink: { flexShrink: 1 },
  side: { paddingHorizontal: space.base },
});
