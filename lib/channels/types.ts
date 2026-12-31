/**
 * Shared shapes and validation of channels (`docs/specs/2026-12-22-channels-design.md`): named chat
 * rooms where the user and member agent sessions post Markdown. Browser-importable: no Node or Bun
 * imports here.
 */

export const WAKE_MODES = ["mention", "all", "silent"] as const;
export type WakeMode = (typeof WAKE_MODES)[number];
export const DEFAULT_WAKE_MODE: WakeMode = "mention";

/** Same cap as `send_to_session` (`MAX_AGENT_TOOL_MESSAGE_CHARS`), so any channel message can also be relayed. */
export const MAX_CHANNEL_MESSAGE_CHARS = 100_000;
export const MAX_CHANNEL_TOPIC_CHARS = 500;
export const DEFAULT_CHANNEL_PAGE = 50;
export const MAX_CHANNEL_PAGE = 200;

const CHANNEL_NAME = /^[a-z0-9][a-z0-9._-]{0,47}$/;

export interface ChannelSummary {
  id: number;
  name: string;
  topic: string;
  createdAt: number;
  /** Set once archived; archived channels stay readable but take no posts. */
  archivedAt: number | null;
  memberCount: number;
  /** The user's read cursor: the newest message id they have seen, 0 for none. */
  lastReadId: number;
  /** Messages after `lastReadId` that the user did not write. */
  unread: number;
  lastMessageId: number | null;
  lastMessageAt: number | null;
}

export interface ChannelMember {
  channelId: number;
  sessionId: string;
  wakeMode: WakeMode;
  addedAt: number;
}

export type ChannelAuthor =
  | { kind: "user" }
  | {
      kind: "session";
      sessionId: string;
      /** The session's name when it posted; the UI prefers the current name while the session exists. */
      label: string | null;
      hostId: string | null;
    };

export interface ChannelMessage {
  id: number;
  channelId: number;
  author: ChannelAuthor;
  /** Markdown source, rendered by `MarkdownBody`. */
  body: string;
  /** Session ids mentioned, each a member when the message was posted. */
  mentions: string[];
  createdAt: number;
}

export interface ChannelDetail extends ChannelSummary {
  members: ChannelMember[];
}

export interface ChannelMessagePage {
  messages: ChannelMessage[];
  /** True when older messages exist before the first one returned. */
  hasMore: boolean;
}

/** Frames of the `{ kind: "channels" }` event-stream channel. */
export type ChannelsEvent =
  | { type: "channels"; channels: ChannelSummary[] }
  | { type: "channel-message"; message: ChannelMessage }
  | { type: "channel-members"; channelId: number; members: ChannelMember[] };

/** Stable error codes of the channel routes, answered as `{ error, code }`. */
export type ChannelErrorCode =
  | "invalid_name"
  | "name_taken"
  | "invalid_topic"
  | "invalid_body"
  | "body_too_long"
  | "invalid_mentions"
  | "invalid_wake_mode"
  | "invalid_session"
  | "invalid_cursor"
  /** A field of the request body has the wrong type (a non-boolean `archived`, say). */
  | "invalid_request"
  | "channel_not_found"
  | "channel_archived"
  | "member_exists"
  | "member_not_found";

/** Lower-cases `value` and returns it when it is a valid channel name, else null. */
export function normalizeChannelName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().toLowerCase();
  return CHANNEL_NAME.test(name) ? name : null;
}

export function isWakeMode(value: unknown): value is WakeMode {
  return typeof value === "string" && (WAKE_MODES as readonly string[]).includes(value);
}
