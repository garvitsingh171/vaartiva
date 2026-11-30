import { Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

type RecoverableErrorProps = { onRetry: () => void };

export function RecoverableError({ onRetry }: RecoverableErrorProps) {
  return (
    <SafeAreaView className="flex-1 bg-canvas dark:bg-dark-canvas">
      <View className="flex-1 justify-center gap-5 px-6">
        <Text
          accessibilityRole="header"
          className="text-3xl font-semibold text-text-primary dark:text-dark-text-primary"
        >
          Something went wrong
        </Text>
        <Text className="text-base text-text-secondary dark:text-dark-text-secondary">
          Vaartiva could not open this screen. You can try again.
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Try opening this screen again"
          className="min-h-12 items-center justify-center self-start rounded-xl bg-action-primary px-5 active:opacity-80 dark:bg-dark-action-primary"
          onPress={onRetry}
        >
          <Text className="font-semibold text-action-on-primary dark:text-dark-action-on-primary">
            Try again
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}
