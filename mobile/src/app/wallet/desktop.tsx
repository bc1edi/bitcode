import { useRouter } from 'expo-router';
import Desktop from '../../screens/wallet/Desktop';

export default function DesktopRoute() {
  const router = useRouter();
  return (
    <Desktop
      onBack={() => router.back()}
      onCopyPassword={() => router.push('/wallet/copy-password')}
      onCopy={() => router.push('/wallet/backup')}
      onProposal={() => router.push('/wallet/proposal')}
    />
  );
}
