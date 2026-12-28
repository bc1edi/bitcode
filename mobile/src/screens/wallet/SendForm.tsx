import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useLocale } from '../../i18n';
import { Button, IconButton, TOUCH } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { CardRow } from '../../ui/CardRow';
import { Choice } from '../../ui/Choice';
import { Dialog } from '../../ui/Dialog';
import { font } from '../../ui/fonts';
import { Icon } from '../../ui/Icon';
import { Problem } from '../../ui/Problem';
import { Text } from '../../ui/Text';
import { useTheme } from '../../ui/theme';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Alert } from '../../ui/wallet/Alert';
import { BITCOIN } from '../../ui/wallet/bitcoin.ts';
import { FAILURE_TEXTS } from '../../ui/wallet/failures.ts';
import { Field } from '../../ui/wallet/Field';
import { correctSeparator, shownPrecision } from '../../ui/wallet/money.ts';
import { offeredTokens } from '../../ui/wallet/ownedTokens.ts';
import { Segment } from '../../ui/wallet/Segment';
import { amountProblem, destinationProblem, readAmount, type SendDraft } from '../../ui/wallet/sendDraft.ts';
import { TokenNotices } from '../../ui/wallet/TokenCheck';
import { useMoney } from '../../ui/wallet/useMoney';
import { useTokens } from '../../ui/wallet/useTokens';
import { useTypedSend } from '../../ui/wallet/useTypedSend';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { WalletIcon } from '../../ui/wallet/WalletIcon';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import { amountToInput } from '../../wallet/amounts.ts';
import { hasUncertainSend, openReserve } from '../../wallet/controller.ts';
import type { FeeRate, SendRequest } from '../../wallet/types.ts';

type SendFormProps = {
  draft: SendDraft;
  isPreparing: boolean;
  onChange(change: Partial<SendDraft>): void;
  onDestination(text: string): void;
  onScan(): void;
  onReview(request: SendRequest): void;
  onReserve(): void;
  onBack(): void;
};

const FEES = {
  slow: ['fee_slow', 'fee_slowBody'],
  normal: ['fee_normal', 'fee_normalBody'],
  fast: ['fee_fast', 'fee_fastBody'],
} as const;

export default function SendForm({ draft, isPreparing, onChange, onDestination, onScan, onReview, onReserve, onBack }: SendFormProps) {
  const t = useWalletText();
  const theme = useTheme();
  const locale = useLocale();
  const money = useMoney();
  const tokens = useTokens();
  const { state, preferences, testToken } = useWallet();
  const { sendError } = useTypedSend();
  const { unit } = preferences;
  const [shown, setShown] = useState({ destination: false, amount: false });
  const [isChoosingFee, setChoosingFee] = useState(false);
  const { asset, destination, amount } = draft;
  const isBitcoin = asset.id === 'btc';
  const spendable = state.balances.find((balance) => balance.asset.id === asset.id)?.spendable ?? (state.balances.length ? '0' : null);

  const wrongDestination = destinationProblem(draft);
  const wrongAmount = amountProblem(draft, unit, locale, spendable);
  const destinationText =
    wrongDestination === null ? null : wrongDestination === 'IS_INVOICE' ? t('send_isInvoice') : wrongDestination === 'IS_ADDRESS' ? t('send_isAddress') : t(FAILURE_TEXTS[wrongDestination]);
  const parsedAmount = readAmount(draft, unit, locale);
  const assets = state.status?.assetsMissing ? [BITCOIN] : [BITCOIN, ...offeredTokens(state.balances, testToken)];
  const needsReserve = !isBitcoin && sendError === 'INSUFFICIENT_SATS';
  const reserve = openReserve(state);
  // The amount of a token is checked above, so what is missing here is bitcoin.
  const failure = !isBitcoin && sendError === 'INSUFFICIENT_FUNDS' ? 'INSUFFICIENT_SATS' : sendError;
  const [feeTitle] = FEES[draft.feeRate];

  const review = () => {
    setShown({ destination: true, amount: true });
    if (wrongDestination || wrongAmount || !parsedAmount.ok) return;
    onReview({ assetId: asset.id, destination, amount: parsedAmount.value, feeRate: draft.feeRate });
  };

  return (
    <WalletScreen
      title={t('send')}
      onBack={onBack}
      actions={
        <>
          <Problem text={needsReserve ? (reserve ? t('reserve_wait') : null) : failure && t(FAILURE_TEXTS[failure])} />
          <ActionButton primary busy={isPreparing} disabled={!destination.trim() || !amount.trim()} label={t('send_review')} onPress={review} />
        </>
      }
    >
      {hasUncertainSend(state) ? <Alert icon="warning" title={t('uncertain_pending')} body={t('uncertain_pendingBody')} /> : null}
      <Segment
        label={t('send_what')}
        disabled={isPreparing}
        options={assets.map((known) => ({ value: known.id, label: tokens.label(known) }))}
        selected={asset.id}
        onSelect={(id) => {
          const next = assets.find((known) => known.id === id);
          if (next && id !== asset.id) onChange({ asset: next, amount: '' });
        }}
      />
      {isBitcoin ? null : <TokenNotices asset={asset} />}
      <Field
        label={t('send_to')}
        hint={t(isBitcoin ? 'send_toAddress' : 'send_toInvoice')}
        problem={shown.destination && destination ? destinationText : null}
        value={destination}
        multiline
        editable={!isPreparing}
        onChangeText={(text) => onDestination(text.trim())}
        onBlur={() => setShown((known) => ({ ...known, destination: true }))}
        trailing={<IconButton icon="scan" label={t('send_scan')} disabled={isPreparing} onPress={onScan} />}
      />
      {needsReserve && !reserve ? <Alert icon="wallet" title={t('reserve_title')} body={t('reserve_body')} onPress={onReserve} /> : null}
      {!isBitcoin && reserve?.state === 'pending' && !sendError ? <Alert icon="check" title={t('reserve_done')} body={t('reserve_doneBody')} /> : null}
      {draft.note ? <Alert icon="warning" title={t('send_note')} body={draft.note} /> : null}
      <View>
        <Field
          label={t('amount')}
          look="amount"
          hint={parsedAmount.ok ? money.euro(parsedAmount.value, asset) : null}
          problem={shown.amount && amount && wrongAmount ? t(FAILURE_TEXTS[wrongAmount]) : null}
          value={amount}
          keyboardType={shownPrecision(asset, unit) ? 'decimal-pad' : 'number-pad'}
          editable={!isPreparing}
          onChangeText={(text) => onChange({ amount: correctSeparator(amount, text, locale) })}
          onBlur={() => setShown((known) => ({ ...known, amount: true }))}
          trailing={<Text variant="strong">{money.ticker(asset)}</Text>}
        />
        <View style={styles.available}>
          <Text variant="small" tone="secondary" style={styles.availableText}>
            {spendable === null ? t('balance_loading') : t('send_available', { amount: money.amount(spendable, asset) })}
          </Text>
          {/* For bitcoin the most that can be sent depends on a fee that only the review knows. */}
          {isBitcoin || !spendable || spendable === '0' ? null : (
            <Pressable
              accessibilityRole="button"
              disabled={isPreparing}
              onPress={() => onChange({ amount: amountToInput(spendable, asset.precision, locale) })}
              android_ripple={{ color: theme.line }}
              style={styles.all}
            >
              <Text variant="small" style={styles.allText}>
                {t('send_all')}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
      <View style={styles.fee}>
        <Card>
          <CardRow
            icon={<WalletIcon name="clock" color={theme.secondary} />}
            label={t(feeTitle)}
            detail={t('fee_later')}
            disabled={isPreparing}
            trailing={<Icon name="chevronRight" size={20} color={theme.secondary} />}
            onPress={() => setChoosingFee(true)}
          />
        </Card>
      </View>
      {isChoosingFee ? (
        <Dialog title={t('fee')} onClose={() => setChoosingFee(false)} actions={<Button variant="text" label={t('cancel')} onPress={() => setChoosingFee(false)} />}>
          <View accessibilityRole="radiogroup">
            {(Object.keys(FEES) as FeeRate[]).map((rate) => (
              <Choice
                key={rate}
                inset={false}
                label={t(FEES[rate][0])}
                detail={t(FEES[rate][1])}
                selected={rate === draft.feeRate}
                onPress={() => {
                  onChange({ feeRate: rate });
                  setChoosingFee(false);
                }}
              />
            ))}
          </View>
        </Dialog>
      ) : null}
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  available: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, paddingHorizontal: space.base + space.xxs },
  availableText: { flexShrink: 1, fontVariant: ['tabular-nums'] },
  all: { minHeight: TOUCH, justifyContent: 'center', paddingLeft: space.sm },
  allText: { fontFamily: font.semibold },
  /** The card brings its own space above. */
  fee: { marginTop: -space.base },
});
