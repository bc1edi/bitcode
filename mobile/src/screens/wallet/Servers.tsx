import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Card } from '../../ui/Card';
import { Choice } from '../../ui/Choice';
import { Problem } from '../../ui/Problem';
import { space } from '../../ui/tokens.ts';
import { ActionButton } from '../../ui/wallet/ActionButton';
import { Field } from '../../ui/wallet/Field';
import { Hint, Lead } from '../../ui/wallet/Paragraph';
import { serverProblems, type ServerForm } from '../../ui/wallet/serverForm.ts';
import { useRequest } from '../../ui/wallet/useRequest';
import { useWalletText } from '../../ui/wallet/useWalletText';
import { useWallet } from '../../ui/wallet/WalletProvider';
import { WalletScreen } from '../../ui/wallet/WalletScreen';
import { validateServers } from '../../wallet/servers.ts';
import type { WalletErrorCode, WalletServers } from '../../wallet/types.ts';

export type ServersProps = {
  /** `create` ends with the wallet made, `restore` only keeps the choice, `change` moves the open wallet. */
  purpose: 'create' | 'restore' | 'change';
  onBack(): void;
  onDone(): void;
};

const FIELDS = [
  { name: 'esploraUrl', label: 'server_esplora', scheme: 'https://' },
  { name: 'rgbProxyUrl', label: 'server_proxy', scheme: 'rpcs://' },
] as const;

export default function Servers({ purpose, onBack, onDone }: ServersProps) {
  const t = useWalletText();
  const { state, actions, publicServers, chosenServers, chooseServers } = useWallet();
  const current = purpose === 'change' ? (state.status?.servers ?? publicServers) : chosenServers;
  const [kind, setKind] = useState<WalletServers['kind']>(current.kind);
  const [form, setForm] = useState<ServerForm>(current.kind === 'own' ? current : { esploraUrl: '', rgbProxyUrl: '' });
  const [left, setLeft] = useState<Partial<Record<keyof ServerForm, boolean>>>({});
  const { isBusy, problem, run, clear } = useRequest();
  const problems = serverProblems(form, publicServers);
  const isOwn = kind === 'own';
  const isValid = !isOwn || (!problems.esploraUrl && !problems.rgbProxyUrl);

  const choose = (next: WalletServers['kind']) => {
    setKind(next);
    clear();
  };
  const problemOf = (code: WalletErrorCode | null, scheme: string) =>
    code && t(code === 'SERVER_NOT_HTTPS' ? 'server_scheme' : 'server_malformed', { scheme });
  const submit = () => {
    const servers = isOwn ? validateServers({ kind: 'own', ...form }) : ({ ok: true, value: publicServers } as const);
    if (!servers.ok) return;
    if (purpose === 'restore') {
      chooseServers(servers.value);
      onDone();
      return;
    }
    void run(() => (purpose === 'create' ? actions.create(servers.value) : actions.setServers(servers.value)), onDone);
  };

  return (
    <WalletScreen
      title={t('server')}
      onBack={onBack}
      actions={
        <>
          <Problem text={problem} />
          {purpose === 'change' ? null : <Hint centered>{t('server_changeable')}</Hint>}
          <ActionButton primary busy={isBusy} disabled={!isValid} label={t(purpose === 'change' ? 'server_save' : 'continue')} onPress={submit} />
        </>
      }
    >
      <Lead>{t('server_lead')}</Lead>
      <View style={styles.choices}>
        <Card group>
          <Choice label={t('server_public')} detail={t('server_publicBody')} selected={!isOwn} onPress={() => choose('public')} />
          <Choice label={t('server_own')} detail={t('server_ownBody')} selected={isOwn} onPress={() => choose('own')} />
        </Card>
      </View>
      {isOwn
        ? FIELDS.map(({ name, label, scheme }) => (
            <Field
              key={name}
              label={t(label)}
              hint={t('server_scheme', { scheme })}
              problem={left[name] && form[name] ? problemOf(problems[name], scheme) : null}
              value={form[name]}
              placeholder={scheme}
              keyboardType="url"
              editable={!isBusy}
              onChangeText={(text) => {
                setForm((known) => ({ ...known, [name]: text }));
                clear();
              }}
              onBlur={() => setLeft((known) => ({ ...known, [name]: true }))}
            />
          ))
        : null}
    </WalletScreen>
  );
}

const styles = StyleSheet.create({
  /** The card brings its own space above. */
  choices: { marginTop: -space.base },
});
