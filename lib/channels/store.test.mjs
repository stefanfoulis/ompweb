import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, beforeEach } from "node:test";
import { Database } from "bun:sqlite";

const agentDir = mkdtempSync(join(tmpdir(), "omp-channels-store-"));
const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = agentDir;

const store = await import("./store.ts");
const { ChannelError } = await import("./errors.ts");

after(() => {
  store.closeChannelStore();
  if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  rmSync(agentDir, { recursive: true, force: true });
});

// One store file for the whole file; each test starts from an empty one.
beforeEach(() => {
  for (const channel of store.listChannels()) store.deleteChannel(channel.id);
});

/** The `ChannelError` `run` raises, or a failure naming what it did instead. */
function refusal(run) {
  try {
    run();
  } catch (error) {
    if (error instanceof ChannelError) return error;
    throw error;
  }
  assert.fail("the operation was accepted");
}

const refuses = (run, code, status) => {
  const error = refusal(run);
  assert.equal(error.code, code);
  assert.equal(error.status, status);
};

const session = (sessionId, label = null, hostId = null) => ({ kind: "session", sessionId, label, hostId });
const post = (channelId, author, body, mentions) => store.postMessage({ channelId, author, body, mentions });

test("a channel name is lower-cased and unique among the channels that are not archived", () => {
  const created = store.createChannel({ name: "Dev-Sync", topic: "  the api change  " });
  assert.equal(created.name, "dev-sync");
  assert.equal(created.topic, "the api change");
  assert.deepEqual(created.members, []);
  assert.equal(created.unread, 0);
  assert.equal(created.lastReadId, 0);
  assert.equal(created.lastMessageId, null);

  refuses(() => store.createChannel({ name: "DEV-SYNC" }), "name_taken", 409);
  for (const name of ["", "-leading", "has space", "x".repeat(49), 7, null]) {
    refuses(() => store.createChannel({ name }), "invalid_name", 400);
  }
  refuses(() => store.createChannel({ name: "topics", topic: "t".repeat(501) }), "invalid_topic", 400);

  // An archived channel releases its name, and cannot take it back while the new one holds it.
  store.updateChannel(created.id, { archived: true });
  const reused = store.createChannel({ name: "dev-sync" });
  assert.notEqual(reused.id, created.id);
  refuses(() => store.updateChannel(created.id, { archived: false }), "name_taken", 409);
  store.deleteChannel(reused.id);
  assert.equal(store.updateChannel(created.id, { archived: false }).archivedAt, null);
});

test("unread counts the messages the user has not seen and did not write", () => {
  const channel = store.createChannel({ name: "unread" });
  store.addMember(channel.id, { sessionId: "sess-a" });

  const mine = post(channel.id, { kind: "user" }, "mine");
  // Posting is seeing: the cursor follows the user's own message.
  assert.equal(store.getChannel(channel.id).lastReadId, mine.id);
  assert.equal(store.getChannel(channel.id).unread, 0);

  const theirs = post(channel.id, session("sess-a", "API", "local"), "theirs");
  assert.equal(store.getChannel(channel.id).unread, 1);
  assert.deepEqual(theirs.author, { kind: "session", sessionId: "sess-a", label: "API", hostId: "local" });

  post(channel.id, { kind: "user" }, "answer");
  assert.equal(store.getChannel(channel.id).unread, 0);
});

test("the read cursor only moves forward and never past the newest message", () => {
  const channel = store.createChannel({ name: "cursor" });
  const first = post(channel.id, session("sess-a"), "one");
  const second = post(channel.id, session("sess-a"), "two");

  assert.equal(store.updateChannel(channel.id, { lastReadId: first.id }).lastReadId, first.id);
  assert.equal(store.updateChannel(channel.id, { lastReadId: 0 }).lastReadId, first.id);
  assert.equal(store.updateChannel(channel.id, { lastReadId: second.id + 1000 }).lastReadId, second.id);
  refuses(() => store.updateChannel(channel.id, { lastReadId: -1 }), "invalid_cursor", 400);
  refuses(() => store.updateChannel(channel.id, { archived: "yes" }), "invalid_request", 400);
});

test("messages page backwards with before and forwards with after", () => {
  const channel = store.createChannel({ name: "paging" });
  const ids = Array.from({ length: 5 }, (_, index) => post(channel.id, session("sess-a"), `m${index}`).id);

  const newest = store.listMessages({ channelId: channel.id, limit: 2 });
  assert.deepEqual(newest.messages.map((message) => message.id), ids.slice(3));
  assert.equal(newest.hasMore, true);

  const older = store.listMessages({ channelId: channel.id, before: String(ids[3]), limit: 2 });
  assert.deepEqual(older.messages.map((message) => message.id), ids.slice(1, 3));
  assert.equal(older.hasMore, true);

  const oldest = store.listMessages({ channelId: channel.id, before: ids[1], limit: 2 });
  assert.deepEqual(oldest.messages.map((message) => message.id), ids.slice(0, 1));
  assert.equal(oldest.hasMore, false);

  // Catch-up after a reconnect: the oldest messages newer than what the client has.
  const caughtUp = store.listMessages({ channelId: channel.id, after: ids[1], limit: 2 });
  assert.deepEqual(caughtUp.messages.map((message) => message.id), ids.slice(2, 4));
  assert.equal(caughtUp.hasMore, true);

  assert.deepEqual(store.listMessages({ channelId: channel.id, limit: "all" }).messages.map((message) => message.id), ids);
  refuses(() => store.listMessages({ channelId: channel.id, before: "soon" }), "invalid_cursor", 400);
  refuses(() => store.listMessages({ channelId: channel.id + 999 }), "channel_not_found", 404);
});

test("a mention names a current member, and repeats collapse", () => {
  const channel = store.createChannel({ name: "mentions" });
  store.addMember(channel.id, { sessionId: "sess-a" });

  assert.deepEqual(post(channel.id, { kind: "user" }, "hi", ["sess-a", "sess-a"]).mentions, ["sess-a"]);
  refuses(() => post(channel.id, { kind: "user" }, "hi", ["sess-b"]), "invalid_mentions", 400);
  refuses(() => post(channel.id, { kind: "user" }, "hi", "sess-a"), "invalid_mentions", 400);
  refuses(() => post(channel.id, { kind: "user" }, "hi", [7]), "invalid_mentions", 400);

  store.removeMember(channel.id, "sess-a");
  refuses(() => post(channel.id, { kind: "user" }, "hi", ["sess-a"]), "invalid_mentions", 400);
});

test("a body must have content and stay within the cap", () => {
  const channel = store.createChannel({ name: "bodies" });
  refuses(() => post(channel.id, { kind: "user" }, "   \n "), "invalid_body", 400);
  refuses(() => post(channel.id, { kind: "user" }, null), "invalid_body", 400);
  refuses(() => post(channel.id, { kind: "user" }, "x".repeat(100_001)), "body_too_long", 400);
  assert.equal(post(channel.id, { kind: "user" }, "  kept  ").body, "kept");
});

test("an archived channel keeps its history and takes no posts", () => {
  const channel = store.createChannel({ name: "archived" });
  const before = post(channel.id, { kind: "user" }, "last word");
  const archived = store.updateChannel(channel.id, { archived: true });
  assert.equal(typeof archived.archivedAt, "number");

  refuses(() => post(channel.id, { kind: "user" }, "after"), "channel_archived", 409);
  assert.deepEqual(store.listMessages({ channelId: channel.id }).messages.map((message) => message.id), [before.id]);
});

test("membership carries a wake mode and is unique per session", () => {
  const channel = store.createChannel({ name: "members" });
  assert.equal(store.addMember(channel.id, { sessionId: "sess-a" }).wakeMode, "mention");
  assert.equal(store.addMember(channel.id, { sessionId: "sess-b", wakeMode: "all" }).wakeMode, "all");
  assert.equal(store.getChannel(channel.id).memberCount, 2);

  refuses(() => store.addMember(channel.id, { sessionId: "sess-a" }), "member_exists", 409);
  refuses(() => store.addMember(channel.id, { sessionId: "" }), "invalid_session", 400);
  refuses(() => store.addMember(channel.id, { sessionId: "x".repeat(513) }), "invalid_session", 400);
  refuses(() => store.addMember(channel.id, { sessionId: "sess-c", wakeMode: "loud" }), "invalid_wake_mode", 400);

  assert.equal(store.updateMember(channel.id, { sessionId: "sess-a", wakeMode: "silent" }).wakeMode, "silent");
  refuses(() => store.updateMember(channel.id, { sessionId: "sess-z", wakeMode: "all" }), "member_not_found", 404);
  refuses(() => store.updateMember(channel.id, { sessionId: "sess-a", wakeMode: undefined }), "invalid_wake_mode", 400);

  store.removeMember(channel.id, "sess-a");
  assert.deepEqual(store.listMembers(channel.id).map((member) => member.sessionId), ["sess-b"]);
  // Removing what is already gone is the state the caller asked for.
  store.removeMember(channel.id, "sess-a");
});

test("deleting a channel takes its members and messages with it", (t) => {
  const channel = store.createChannel({ name: "cascade" });
  store.addMember(channel.id, { sessionId: "sess-a" });
  post(channel.id, { kind: "user" }, "gone with it");
  store.deleteChannel(channel.id);

  refuses(() => store.getChannel(channel.id), "channel_not_found", 404);
  refuses(() => store.deleteChannel(channel.id), "channel_not_found", 404);

  const database = new Database(join(agentDir, "omp-web", "channels.sqlite"), { readonly: true });
  t.after(() => database.close(true));
  assert.equal(database.prepare("SELECT COUNT(*) AS n FROM members WHERE channel_id = ?").get(channel.id).n, 0);
  assert.equal(database.prepare("SELECT COUNT(*) AS n FROM messages WHERE channel_id = ?").get(channel.id).n, 0);
  assert.equal(database.prepare("PRAGMA user_version").get().user_version, 1);
});

test("a new message is announced before the list snapshot that counts it", (t) => {
  const channel = store.createChannel({ name: "events" });
  const events = [];
  t.after(store.onChannelsEvent((event) => events.push(event)));

  store.addMember(channel.id, { sessionId: "sess-a" });
  assert.deepEqual(events.map((event) => event.type), ["channel-members", "channels"]);
  assert.deepEqual(events[0].members.map((member) => member.sessionId), ["sess-a"]);

  events.length = 0;
  const message = post(channel.id, session("sess-a", "API"), "ping");
  assert.deepEqual(events.map((event) => event.type), ["channel-message", "channels"]);
  assert.equal(events[0].message.id, message.id);
  assert.equal(events[1].channels.find((summary) => summary.id === channel.id).unread, 1);
});

test("the channel list puts live channels first, each by its last activity", () => {
  store.createChannel({ name: "quiet" });
  const busy = store.createChannel({ name: "busy" });
  const old = store.createChannel({ name: "old" });
  store.updateChannel(old.id, { archived: true });
  post(busy.id, { kind: "user" }, "activity");

  assert.deepEqual(store.listChannels().map((summary) => summary.name), ["busy", "quiet", "old"]);
});
