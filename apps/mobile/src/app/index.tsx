import { ScrollView, Text, View } from 'react-native';
import { Link } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function HomeScreen() {
  return (
    <SafeAreaView className="flex-1 bg-canvas dark:bg-dark-canvas">
      <ScrollView
        className="flex-1"
        contentContainerClassName="min-h-full px-6 py-5"
        contentInsetAdjustmentBehavior="automatic"
      >
        <View className="flex-row items-center justify-between border-b border-border-subtle pb-5 dark:border-dark-border-subtle">
          <Text
            accessibilityLabel="Vaartiva"
            className="text-2xl font-semibold tracking-tight text-text-primary dark:text-dark-text-primary"
          >
            vaarti<Text className="text-action-primary dark:text-dark-action-primary">va</Text>
          </Text>
          <Text className="text-sm font-medium text-text-secondary dark:text-dark-text-secondary">
            Mobile foundation
          </Text>
        </View>

        <View className="flex-1 justify-center py-16">
          <View className="mb-6 flex-row items-center gap-3">
            <View
              accessible={false}
              className="h-2 w-2 rounded-full bg-action-primary dark:bg-dark-action-primary"
            />
            <Text className="text-sm font-medium text-text-secondary dark:text-dark-text-secondary">
              Meet together. Think together. Get things done.
            </Text>
          </View>

          <Text
            accessibilityRole="header"
            className="mb-7 text-4xl font-medium tracking-tight text-text-primary dark:text-dark-text-primary"
          >
            Conversations, amplified by intelligence.
          </Text>

          <Text className="mb-10 text-lg text-text-secondary dark:text-dark-text-secondary">
            An AI-native meeting and collaboration platform designed to bring people, knowledge, and
            intelligent assistance together.
          </Text>

          <View
            accessibilityRole="text"
            className="flex-row items-center gap-3 self-start rounded-full border border-border-subtle bg-surface px-4 py-3 dark:border-dark-border-subtle dark:bg-dark-surface"
          >
            <View
              accessible={false}
              className="h-2 w-2 rounded-full bg-status-success dark:bg-dark-status-success"
            />
            <Text className="text-sm text-text-primary dark:text-dark-text-primary">
              Mobile application foundation initialized
            </Text>
          </View>
        </View>

        {__DEV__ ? (
          <Link
            href="/(dev)/livekit-spike"
            className="self-start rounded-xl bg-action-primary px-4 py-3 dark:bg-dark-action-primary"
          >
            <Text className="font-semibold text-white">Open LiveKit feasibility spike</Text>
          </Link>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
