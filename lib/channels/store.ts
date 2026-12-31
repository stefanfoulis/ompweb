import { mkdirSync } from "fs";
import { join } from "path";
import { Database } from "bun:sqlite";
import { getAgentDir } from "../omp/paths";
import { isRecord } from "../type-guards";
import { ChannelError } from "./errors";
import {
  DEFAULT_CHANNEL_PAGE,
  DEFAULT_WAKE_MODE,
  MAX_CHANNEL_MESSAGE_CHARS,
  MAX_CHANNEL_PAGE,
  MAX_CHANNEL_TOPIC_CHARS,
  isWakeMode,
  normalizeChannelName,
  type ChannelAuthor,
  type ChannelDetail,
  type ChannelMember,
  type ChannelMessage,
  type ChannelMessagePage,
  type ChannelSummary,
  type ChannelsEvent,
  type WakeMode,
} from "./types";

/**
 * Server-only channel store in omp-web's data directory (`docs/specs/2026-12-22-channels-design.md`):
 * channels, their members and the whole message history. Every omp-web instance sharing the agent
 * directory shares it; SQLite serializes their writes.
 *
 * Validation lives here rather than in the routes, so the agent tools of step 2 refuse exactly what
 * the browser routes refuse. Every refusal is a `ChannelError` carrying the code the routes answer.
 */

/** omp session ids are opaque; the cap only keeps a pathological value out of the store. */
const MAX_SESSION_ID_CHARS = 512;

declare global {
  var __ompChannelStore: { path: string; db: Database } | undefined;
  var __ompChannelListeners: Set<(event: ChannelsEvent) => void> | undefined;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  topic TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  archived_at INTEGER,
  last_read_id INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS channels_live_name ON channels (name) WHERE archived_at IS NULL;
CREATE TABLE IF NOT EXISTS members (
  channel_id INTEGER NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  wake_mode TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (channel_id, session_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id INTEGER NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
  author_kind TEXT NOT NULL,
  author_session_id TEXT,
  author_label TEXT,
  author_host_id TEXT,
  body TEXT NOT NULL,
  mentions TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_channel ON messages (channel_id, id);
PRAGMA user_version = 1;
`;

function transaction<T>(db: Database, run: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = run();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.inTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

/** The store for the current agent directory; reopened when PI_CODING_AGENT_DIR changes. */
function db(): Database {
  const dir = join(getAgentDir(), "omp-web");
  const path = join(dir, "channels.sqlite");
  const cached = globalThis.__ompChannelStore;
  if (cached?.path === path) return cached.db;
  const database = open(dir, path);
  // Only a working store replaces the cached one; a failed open leaves it usable.
  closeChannelStore();
  globalThis.__ompChannelStore = { path, db: database };
  return database;
}

/** Closes the cached store. `close(true)` finalizes the statements still alive: without it the file stays open until GC, and Windows keeps it locked. */
export function closeChannelStore(): void {
  globalThis.__ompChannelStore?.db.close(true);
  globalThis.__ompChannelStore = undefined;
}

function open(dir: string, path: string): Database {
  mkdirSync(dir, { recursive: true });
  const database = new Database(path);
  try {
    database.exec("PRAGMA busy_timeout = 5000");
    // Switching a new database to WAL takes an exclusive lock that ignores busy_timeout; another omp-web may hold it.
    for (let attempt = 0; ; attempt++) {
      try {
        database.exec("PRAGMA journal_mode = WAL");
        break;
      } catch (error) {
        if (!isRecord(error) || error.errno !== 5 || attempt >= 250) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      }
    }
    // NORMAL is the documented safe pairing with WAL: no corruption, only the last commits can be lost on power failure.
    database.exec("PRAGMA synchronous = NORMAL");
    // Per connection, and before any write: members and messages go with their channel.
    database.exec("PRAGMA foreign_keys = ON");
    transaction(database, () => database.exec(SCHEMA));
    return database;
  } catch (error) {
    database.close(true);
    throw error;
  }
}

// ---------------------------------------------------------------- change events

/**
 * Frames of every channel change, for the `{ kind: "channels" }` event-stream channel. Only this
 * process's writes are seen; another omp-web on the same store has its own listeners.
 */
export function onChannelsEvent(listener: (event: ChannelsEvent) => void): () => void {
  const listeners = (globalThis.__ompChannelListeners ??= new Set());
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit(...events: ChannelsEvent[]): void {
  const listeners = globalThis.__ompChannelListeners;
  if (!listeners?.size) return;
  for (const event of events) for (const listener of [...listeners]) listener(event);
}

/** The list snapshot every list-affecting change ends with. */
function channelsEvent(): ChannelsEvent {
  return { type: "channels", channels: listChannels() };
}

function membersEvent(channelId: number): ChannelsEvent {
  return { type: "channel-members", channelId, members: listMembers(channelId) };
}

// ---------------------------------------------------------------- validation

function requireName(value: unknown): string {
  const name = normalizeChannelName(value);
  if (!name) throw new ChannelError("invalid_name", 400, "A channel name is 1-48 characters of a-z, 0-9, dot, dash or underscore, starting with a letter or digit");
  return name;
}

function requireTopic(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new ChannelError("invalid_topic", 400, "topic must be a string");
  const topic = value.trim();
  if (topic.length > MAX_CHANNEL_TOPIC_CHARS) throw new ChannelError("invalid_topic", 400, `topic is limited to ${MAX_CHANNEL_TOPIC_CHARS} characters`);
  return topic;
}

function requireSessionId(value: unknown): string {
  const sessionId = typeof value === "string" ? value.trim() : "";
  if (!sessionId || sessionId.length > MAX_SESSION_ID_CHARS) throw new ChannelError("invalid_session", 400, "sessionId must be a session id");
  return sessionId;
}

function requireWakeMode(value: unknown): WakeMode {
  if (value === undefined || value === null) return DEFAULT_WAKE_MODE;
  if (!isWakeMode(value)) throw new ChannelError("invalid_wake_mode", 400, "wakeMode must be mention, all or silent");
  return value;
}

/** A message id from a query string or a JSON body; absent stays absent. */
function optionalCursor(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const id = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 0) throw new ChannelError("invalid_cursor", 400, "Cursors are message ids");
  return id;
}

/** A page size that is not a positive integer falls back to the default; larger ones are clamped. */
function pageLimit(value: unknown): number {
  const raw = typeof value === "string" ? Number(value) : value;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1) return DEFAULT_CHANNEL_PAGE;
  return Math.min(raw, MAX_CHANNEL_PAGE);
}

// ---------------------------------------------------------------- reads

type ChannelRow = {
  id: number;
  name: string;
  topic: string;
  created_at: number;
  archived_at: number | null;
  last_read_id: number;
  member_count: number;
  unread: number;
  last_message_id: number | null;
  last_message_at: number | null;
};

// Unread counts what the user has not seen and did not write: a session's messages after the cursor.
const SUMMARY_COLUMNS = `
  c.id, c.name, c.topic, c.created_at, c.archived_at, c.last_read_id,
  (SELECT COUNT(*) FROM members m WHERE m.channel_id = c.id) AS member_count,
  (SELECT COUNT(*) FROM messages x WHERE x.channel_id = c.id AND x.id > c.last_read_id AND x.author_kind <> 'user') AS unread,
  (SELECT MAX(x.id) FROM messages x WHERE x.channel_id = c.id) AS last_message_id,
  (SELECT x.created_at FROM messages x WHERE x.channel_id = c.id ORDER BY x.id DESC LIMIT 1) AS last_message_at
`;

function toSummary(row: ChannelRow): ChannelSummary {
  return {
    id: row.id,
    name: row.name,
    topic: row.topic,
    createdAt: row.created_at,
    archivedAt: row.archived_at,
    memberCount: row.member_count,
    lastReadId: row.last_read_id,
    unread: row.unread,
    lastMessageId: row.last_message_id,
    lastMessageAt: row.last_message_at,
  };
}

/** Live channels first, each group newest activity first. */
export function listChannels(): ChannelSummary[] {
  const rows = db()
    .prepare(`SELECT ${SUMMARY_COLUMNS} FROM channels c ORDER BY (c.archived_at IS NOT NULL), COALESCE(last_message_at, c.created_at) DESC, c.id DESC`)
    .all() as ChannelRow[];
  return rows.map(toSummary);
}

function summaryOf(id: number): ChannelSummary {
  const row = db().prepare(`SELECT ${SUMMARY_COLUMNS} FROM channels c WHERE c.id = ?`).get(id) as ChannelRow | null;
  if (!row) throw new ChannelError("channel_not_found", 404, "Channel not found");
  return toSummary(row);
}

/** The channel with its members, or `channel_not_found`. */
export function getChannel(channelId: number): ChannelDetail {
  return { ...summaryOf(channelId), members: listMembers(channelId) };
}

type MemberRow = { channel_id: number; session_id: string; wake_mode: string; added_at: number };

export function listMembers(channelId: number): ChannelMember[] {
  const rows = db().prepare("SELECT channel_id, session_id, wake_mode, added_at FROM members WHERE channel_id = ? ORDER BY added_at, session_id").all(channelId) as MemberRow[];
  return rows.map((row) => ({
    channelId: row.channel_id,
    sessionId: row.session_id,
    // A wake mode this build no longer knows reads as the default rather than leaking into the UI.
    wakeMode: isWakeMode(row.wake_mode) ? row.wake_mode : DEFAULT_WAKE_MODE,
    addedAt: row.added_at,
  }));
}

type MessageRow = {
  id: number;
  channel_id: number;
  author_kind: string;
  author_session_id: string | null;
  author_label: string | null;
  author_host_id: string | null;
  body: string;
  mentions: string;
  created_at: number;
};

function toMessage(row: MessageRow): ChannelMessage {
  const author: ChannelAuthor =
    row.author_kind === "session"
      ? { kind: "session", sessionId: row.author_session_id ?? "", label: row.author_label, hostId: row.author_host_id }
      : { kind: "user" };
  let mentions: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.mentions);
    if (Array.isArray(parsed)) mentions = parsed.filter((value): value is string => typeof value === "string");
  } catch {
    // A row written by a future schema stays readable without its mentions.
  }
  return { id: row.id, channelId: row.channel_id, author, body: row.body, mentions, createdAt: row.created_at };
}

const MESSAGE_COLUMNS = "id, channel_id, author_kind, author_session_id, author_label, author_host_id, body, mentions, created_at";

/**
 * One page, oldest first. Without a cursor it is the newest `limit` messages; `before` pages into
 * the older ones, `after` returns the oldest messages newer than it (catch-up after a reconnect).
 */
export function listMessages({ channelId, before, after, limit }: { channelId: number; before?: unknown; after?: unknown; limit?: unknown }): ChannelMessagePage {
  summaryOf(channelId);
  const beforeId = optionalCursor(before);
  const afterId = optionalCursor(after);
  const size = pageLimit(limit);
  const database = db();
  const bounds = [afterId === undefined ? "" : "AND id > ?", beforeId === undefined ? "" : "AND id < ?"].join(" ");
  const args = [channelId, ...(afterId === undefined ? [] : [afterId]), ...(beforeId === undefined ? [] : [beforeId]), size];
  // `after` walks forward from the cursor, every other page backwards from the newest message.
  const order = afterId === undefined ? "DESC" : "ASC";
  const rows = database.prepare(`SELECT ${MESSAGE_COLUMNS} FROM messages WHERE channel_id = ? ${bounds} ORDER BY id ${order} LIMIT ?`).all(...args) as MessageRow[];
  const messages = (order === "DESC" ? rows.reverse() : rows).map(toMessage);
  const oldest = messages[0];
  const hasMore = oldest ? Boolean(database.prepare("SELECT 1 FROM messages WHERE channel_id = ? AND id < ? LIMIT 1").get(channelId, oldest.id)) : false;
  return { messages, hasMore };
}

// ---------------------------------------------------------------- channel writes

export function createChannel({ name, topic }: { name: unknown; topic?: unknown }): ChannelDetail {
  const channelName = requireName(name);
  const channelTopic = requireTopic(topic);
  const database = db();
  const id = transaction(database, () => {
    // The write lock makes this check and the insert one step for every instance on this store;
    // the partial unique index keeps the invariant even so.
    if (database.prepare("SELECT 1 FROM channels WHERE name = ? AND archived_at IS NULL").get(channelName)) {
      throw new ChannelError("name_taken", 409, `A channel named ${channelName} already exists`);
    }
    return Number(database.prepare("INSERT INTO channels (name, topic, created_at) VALUES (?, ?, ?)").run(channelName, channelTopic, Date.now()).lastInsertRowid);
  });
  emit(channelsEvent());
  return getChannel(id);
}

/**
 * Renames, re-topics, archives or moves the read cursor. `lastReadId` only moves forward and never
 * past the newest message, so a stale client cannot hide messages it has not shown.
 */
export function updateChannel(channelId: number, patch: { name?: unknown; topic?: unknown; archived?: unknown; lastReadId?: unknown }): ChannelDetail {
  const name = patch.name === undefined ? undefined : requireName(patch.name);
  const topic = patch.topic === undefined ? undefined : requireTopic(patch.topic);
  if (patch.archived !== undefined && typeof patch.archived !== "boolean") throw new ChannelError("invalid_request", 400, "archived must be a boolean");
  const archived = patch.archived as boolean | undefined;
  const lastReadId = optionalCursor(patch.lastReadId);
  const database = db();
  transaction(database, () => {
    const row = database.prepare("SELECT id, name, archived_at, last_read_id FROM channels WHERE id = ?").get(channelId) as
      | { id: number; name: string; archived_at: number | null; last_read_id: number }
      | null;
    if (!row) throw new ChannelError("channel_not_found", 404, "Channel not found");
    const nextName = name ?? row.name;
    const nextArchivedAt = archived === undefined ? row.archived_at : archived ? (row.archived_at ?? Date.now()) : null;
    // Only live channels share a name space: a rename, and un-archiving under a taken name, collide.
    if (nextArchivedAt === null && (nextName !== row.name || row.archived_at !== null)) {
      if (database.prepare("SELECT 1 FROM channels WHERE name = ? AND archived_at IS NULL AND id <> ?").get(nextName, channelId)) {
        throw new ChannelError("name_taken", 409, `A channel named ${nextName} already exists`);
      }
    }
    if (name !== undefined) database.prepare("UPDATE channels SET name = ? WHERE id = ?").run(nextName, channelId);
    if (topic !== undefined) database.prepare("UPDATE channels SET topic = ? WHERE id = ?").run(topic, channelId);
    if (archived !== undefined) database.prepare("UPDATE channels SET archived_at = ? WHERE id = ?").run(nextArchivedAt, channelId);
    if (lastReadId !== undefined) {
      const newest = Number((database.prepare("SELECT MAX(id) AS newest FROM messages WHERE channel_id = ?").get(channelId) as { newest: number | null } | null)?.newest ?? 0);
      const cursor = Math.max(row.last_read_id, Math.min(lastReadId, newest));
      if (cursor !== row.last_read_id) database.prepare("UPDATE channels SET last_read_id = ? WHERE id = ?").run(cursor, channelId);
    }
  });
  emit(channelsEvent());
  return getChannel(channelId);
}

/** Removes the channel with its members and history (cascade). */
export function deleteChannel(channelId: number): void {
  if (db().prepare("DELETE FROM channels WHERE id = ?").run(channelId).changes === 0) {
    throw new ChannelError("channel_not_found", 404, "Channel not found");
  }
  emit(channelsEvent());
}

// ---------------------------------------------------------------- members

/**
 * Adds a session to the channel. The session is not looked up: a member may live on another host,
 * or be resumed later; the UI picks from the session list.
 */
export function addMember(channelId: number, { sessionId, wakeMode }: { sessionId: unknown; wakeMode?: unknown }): ChannelMember {
  const id = requireSessionId(sessionId);
  const mode = requireWakeMode(wakeMode);
  const database = db();
  transaction(database, () => {
    summaryOf(channelId);
    if (database.prepare("SELECT 1 FROM members WHERE channel_id = ? AND session_id = ?").get(channelId, id)) {
      throw new ChannelError("member_exists", 409, "That session is already a member");
    }
    database.prepare("INSERT INTO members (channel_id, session_id, wake_mode, added_at) VALUES (?, ?, ?, ?)").run(channelId, id, mode, Date.now());
  });
  emit(membersEvent(channelId), channelsEvent());
  return listMembers(channelId).find((member) => member.sessionId === id)!;
}

export function updateMember(channelId: number, { sessionId, wakeMode }: { sessionId: unknown; wakeMode: unknown }): ChannelMember {
  const id = requireSessionId(sessionId);
  if (wakeMode === undefined || wakeMode === null) throw new ChannelError("invalid_wake_mode", 400, "wakeMode is required");
  const mode = requireWakeMode(wakeMode);
  summaryOf(channelId);
  if (db().prepare("UPDATE members SET wake_mode = ? WHERE channel_id = ? AND session_id = ?").run(mode, channelId, id).changes === 0) {
    throw new ChannelError("member_not_found", 404, "That session is not a member");
  }
  emit(membersEvent(channelId), channelsEvent());
  return listMembers(channelId).find((member) => member.sessionId === id)!;
}

export function removeMember(channelId: number, sessionId: unknown): void {
  const id = requireSessionId(sessionId);
  summaryOf(channelId);
  // Removing a member that is already gone is the state the caller asked for; only a real
  // removal is worth a frame.
  if (db().prepare("DELETE FROM members WHERE channel_id = ? AND session_id = ?").run(channelId, id).changes === 0) return;
  emit(membersEvent(channelId), channelsEvent());
}

// ---------------------------------------------------------------- messages

/**
 * Appends a message. The author comes from the caller's own authority — the HTTP route always
 * passes `{ kind: "user" }`, the agent tool of step 2 the calling session — never from the body.
 * A user message also moves the read cursor: the user has seen what they just wrote.
 */
export function postMessage({ channelId, author, body, mentions }: { channelId: number; author: ChannelAuthor; body: unknown; mentions?: unknown }): ChannelMessage {
  if (typeof body !== "string" || !body.trim()) throw new ChannelError("invalid_body", 400, "A message needs a body");
  const text = body.trim();
  if (text.length > MAX_CHANNEL_MESSAGE_CHARS) throw new ChannelError("body_too_long", 400, `A message is limited to ${MAX_CHANNEL_MESSAGE_CHARS} characters`);
  if (mentions !== undefined && mentions !== null && !Array.isArray(mentions)) throw new ChannelError("invalid_mentions", 400, "mentions must be an array of session ids");
  const wanted = Array.isArray(mentions) ? mentions : [];
  if (wanted.some((value) => typeof value !== "string")) throw new ChannelError("invalid_mentions", 400, "mentions must be an array of session ids");
  const mentioned = [...new Set(wanted as string[])];
  const database = db();
  const id = transaction(database, () => {
    const row = database.prepare("SELECT archived_at FROM channels WHERE id = ?").get(channelId) as { archived_at: number | null } | null;
    if (!row) throw new ChannelError("channel_not_found", 404, "Channel not found");
    if (row.archived_at !== null) throw new ChannelError("channel_archived", 409, "This channel is archived");
    const members = new Set(listMembers(channelId).map((member) => member.sessionId));
    const unknown = mentioned.find((sessionId) => !members.has(sessionId));
    if (unknown !== undefined) throw new ChannelError("invalid_mentions", 400, "Only members of the channel can be mentioned");
    const session = author.kind === "session" ? author : undefined;
    const messageId = Number(
      database
        .prepare(`INSERT INTO messages (channel_id, author_kind, author_session_id, author_label, author_host_id, body, mentions, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(channelId, author.kind, session?.sessionId ?? null, session?.label ?? null, session?.hostId ?? null, text, JSON.stringify(mentioned), Date.now()).lastInsertRowid,
    );
    if (author.kind === "user") database.prepare("UPDATE channels SET last_read_id = ? WHERE id = ?").run(messageId, channelId);
    return messageId;
  });
  const row = database.prepare(`SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id = ?`).get(id) as MessageRow;
  const message = toMessage(row);
  // The message first, then the list it changed: a client that renders the frame has the summary
  // (unread, last activity) that already counts it.
  emit({ type: "channel-message", message }, channelsEvent());
  return message;
}
