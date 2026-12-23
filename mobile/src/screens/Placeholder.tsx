// Stands in for the real screens until they are written.
import { Pressable, ScrollView, Text } from 'react-native';

export default function Placeholder({ title, actions }: { title: string; actions: [string, () => void][] }) {
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 24, gap: 16, backgroundColor: '#fff' }}>
      <Text accessibilityRole="header" style={{ fontSize: 24 }}>
        {title}
      </Text>
      {actions.map(([label, run]) => (
        <Pressable key={label} accessibilityRole="button" onPress={run}>
          <Text style={{ fontSize: 18 }}>{label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}
