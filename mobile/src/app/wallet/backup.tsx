import { useRouter } from 'expo-router';
import Backup from '../../screens/wallet/Backup';

export default function BackupRoute() {
  const router = useRouter();
  return <Backup onBack={() => router.back()} onCopyPassword={() => router.push('/wallet/copy-password')} />;
}
