export const reactionTopic = 'vaartiva.reaction.v1';
export const reactionLifetime = 3500;
export const reactions = Object.freeze({
  '👍': 'Thumbs up',
  '❤️': 'Heart',
  '🎉': 'Celebration',
  '👏': 'Applause',
  '😂': 'Laugh',
  '😮': 'Surprise',
  '👎': 'Thumbs down',
});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function isReactionInput(value) {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === 2 &&
    typeof value.id === 'string' &&
    uuid.test(value.id) &&
    typeof value.emoji === 'string' &&
    Object.hasOwn(reactions, value.emoji)
  );
}
export function readReaction(data, session, now) {
  if (data.length > 512) return null;
  try {
    const value = JSON.parse(new TextDecoder().decode(data));
    if (
      !isReactionInput({ id: value.id, emoji: value.emoji }) ||
      Object.keys(value).length !== 5 ||
      value.session !== session ||
      typeof value.sender !== 'string' ||
      !/^[agr]_/.test(value.sender) ||
      !uuid.test(value.sender.slice(2)) ||
      !Number.isSafeInteger(value.sentAt) ||
      value.sentAt > now + 1000 ||
      value.sentAt + reactionLifetime <= now
    )
      return null;
    return value;
  } catch {
    return null;
  }
}
