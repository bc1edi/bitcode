import { useRouter } from 'expo-router';
import WalletSettings from '../../screens/wallet/WalletSettings';

export default function WalletSettingsRoute() {
  const router = useRouter();
  return (
    <WalletSettings
      onBack={() => router.back()}
      onBackup={() => router.push('/wallet/backup')}
      onReserve={() => router.push('/wallet/reserve')}
      onDesktop={() => router.push('/wallet/desktop')}
      onServer={() => router.push({ pathname: '/wallet/servers', params: { purpose: 'change' } })}
      onApp={() => router.push('/wallet/app')}
      onErased={() => router.dismissTo('/')}
    />
  );
}
