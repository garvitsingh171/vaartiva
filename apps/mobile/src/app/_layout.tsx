import '@/styles/global.css';

import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { RecoverableError } from '@/components/shared/RecoverableError';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false }} />
    </SafeAreaProvider>
  );
}

export function ErrorBoundary({ retry }: { error: Error; retry: () => void }) {
  return <RecoverableError onRetry={retry} />;
}
