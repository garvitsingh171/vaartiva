export const reactionTopic: string;
export const reactionLifetime: number;
export const reactions: Readonly<Record<'👍' | '❤️' | '🎉' | '👏' | '😂' | '😮' | '👎', string>>;
export type ReactionInput = { id: string; emoji: keyof typeof reactions };
export type MeetingReaction = ReactionInput & { session: string; sender: string; sentAt: number };
export function isReactionInput(value: unknown): value is ReactionInput;
export function readReaction(
  data: Uint8Array,
  session: string,
  now: number,
): MeetingReaction | null;
