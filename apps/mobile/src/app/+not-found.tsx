import { Link } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function NotFoundScreen() {
  return (
    <SafeAreaView className="flex-1 bg-canvas dark:bg-dark-canvas">
      <View className="flex-1 justify-center gap-5 px-6">
        <Text
          accessibilityRole="header"
          className="text-3xl font-semibold text-text-primary dark:text-dark-text-primary"
        >
          Screen not found
        </Text>
        <Text className="text-base text-text-secondary dark:text-dark-text-secondary">
          This destination is unavailable. Return to the Vaartiva home screen to continue.
        </Text>
        <Link href="/" asChild>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Return to the Vaartiva home screen"
            className="min-h-12 items-center justify-center self-start rounded-xl bg-action-primary px-5 active:opacity-80 dark:bg-dark-action-primary"
          >
            <Text className="font-semibold text-action-on-primary dark:text-dark-action-on-primary">
              Go home
            </Text>
          </Pressable>
        </Link>
      </View>
    </SafeAreaView>
  );
}
