import { useRouter } from 'expo-router';
import Settings from '../screens/Settings';

export default function SettingsRoute() {
  const router = useRouter();
  return <Settings onBack={() => router.back()} />;
}
