import { useRouter } from 'expo-router';
import Settings from '../../screens/Settings';

/** The settings of the app for a phone without a linked computer. */
export default function AppSettingsRoute() {
  const router = useRouter();
  return <Settings onBack={() => router.back()} />;
}
