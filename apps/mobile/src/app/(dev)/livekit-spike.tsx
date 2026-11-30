import { LiveKitSpikeScreen } from '@/features/livekit-spike/livekit-spike-screen';
import { Link } from 'expo-router';
import { Text, View } from 'react-native';

export default function LiveKitSpikeRoute() {
  if (!__DEV__) {
    return (
      <View className="flex-1 items-center justify-center gap-4 bg-canvas dark:bg-dark-canvas">
        <Text className="text-lg text-text-primary dark:text-dark-text-primary">
          This development screen is unavailable in release builds.
        </Text>
        <Link href="/" className="text-action-primary dark:text-dark-action-primary">
          Return to Vaartiva
        </Link>
      </View>
    );
  }

  return <LiveKitSpikeScreen />;
}
