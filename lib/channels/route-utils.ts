import { ChannelError } from "./errors";

/**
 * The `[id]` path segment as a channel id. Ids are SQLite row ids, so anything but a positive
 * integer names no channel and is answered like a missing one.
 */
export function channelIdOr404({ id }: { id: string }): number {
  const channelId = /^\d+$/.test(id) ? Number(id) : NaN;
  if (!Number.isSafeInteger(channelId) || channelId < 1) throw new ChannelError("channel_not_found", 404, "Channel not found");
  return channelId;
}
