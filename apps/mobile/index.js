import { registerGlobals } from '@livekit/react-native';

// Expo Router still owns route registration; LiveKit's WebRTC globals must exist first.
registerGlobals();
require('expo-router/entry');
