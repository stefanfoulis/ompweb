import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, beforeEach } from "node:test";

const agentDir = mkdtempSync(join(tmpdir(), "omp-channels-routes-"));
const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = agentDir;

const store = await import("./store.ts");
const channels = await import("../../app/api/channels/route.ts");
const channel = await import("../../app/api/channels/[id]/route.ts");
const messages = await import("../../app/api/channels/[id]/messages/route.ts");
const members = await import("../../app/api/channels/[id]/members/route.ts");

after(() => {
  store.closeChannelStore();
  if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  rmSync(agentDir, { recursive: true, force: true });
});

beforeEach(() => {
  for (const summary of store.listChannels()) store.deleteChannel(summary.id);
});

const json = (path, method, body) =>
  new Request(`http://localhost${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const params = (id) => ({ params: Promise.resolve({ id: String(id) }) });

/** `{ status, body }` of a handler's answer; a 204 has no body. */
async function answer(response) {
  return { status: response.status, body: response.status === 204 ? null : await response.json() };
}

test("the list and create route answer the summary shape and the name errors", async () => {
  assert.deepEqual(await answer(await channels.GET()), { status: 200, body: { channels: [] } });

  const created = await answer(await channels.POST(json("/api/channels", "POST", { name: "Release", topic: "ship it" })));
  assert.equal(created.status, 201);
  assert.equal(created.body.name, "release");
  assert.deepEqual(created.body.members, []);

  assert.deepEqual(await answer(await channels.POST(json("/api/channels", "POST", { name: "release" }))), {
    status: 409,
    body: { error: "A channel named release already exists", code: "name_taken" },
  });
  assert.equal((await channels.POST(json("/api/channels", "POST", { name: "no spaces" }))).status, 400);
  // A body that is not an object is a missing name, not a 500.
  assert.equal((await answer(await channels.POST(json("/api/channels", "POST")))).body.code, "invalid_name");

  const list = await answer(await channels.GET());
  assert.deepEqual(list.body.channels.map((summary) => summary.name), ["release"]);
});

test("a channel id that names no channel is a 404, whatever it looks like", async () => {
  for (const id of ["abc", "0", "-3", "1.5", "99999"]) {
    assert.deepEqual(await answer(await channel.GET(new Request("http://localhost/api/channels/x"), params(id))), {
      status: 404,
      body: { error: "Channel not found", code: "channel_not_found" },
    });
  }
});

test("PATCH renames, archives and moves the read cursor; DELETE removes the channel", async () => {
  const created = store.createChannel({ name: "patch-me" });
  const posted = store.postMessage({ channelId: created.id, author: { kind: "session", sessionId: "sess-a", label: null, hostId: null }, body: "unread" });

  const renamed = await answer(await channel.PATCH(json("/api/channels/x", "PATCH", { name: "Renamed", topic: "now with a topic" }), params(created.id)));
  assert.equal(renamed.body.name, "renamed");
  assert.equal(renamed.body.topic, "now with a topic");
  assert.equal(renamed.body.unread, 1);

  const read = await answer(await channel.PATCH(json("/api/channels/x", "PATCH", { lastReadId: posted.id + 50 }), params(created.id)));
  assert.equal(read.body.lastReadId, posted.id);
  assert.equal(read.body.unread, 0);

  const archived = await answer(await channel.PATCH(json("/api/channels/x", "PATCH", { archived: true }), params(created.id)));
  assert.equal(typeof archived.body.archivedAt, "number");

  assert.deepEqual(await answer(await channel.DELETE(new Request("http://localhost/api/channels/x"), params(created.id))), { status: 204, body: null });
  assert.equal((await channel.DELETE(new Request("http://localhost/api/channels/x"), params(created.id))).status, 404);
});

test("a posted message is the user's, whatever the body claims", async () => {
  const created = store.createChannel({ name: "authors" });
  store.addMember(created.id, { sessionId: "sess-a" });

  const posted = await answer(
    await messages.POST(
      json("/api/channels/x/messages", "POST", {
        body: "from the browser",
        mentions: ["sess-a"],
        author: { kind: "session", sessionId: "sess-a", label: "API", hostId: "local" },
        authorKind: "session",
      }),
      params(created.id),
    ),
  );
  assert.equal(posted.status, 201);
  assert.deepEqual(posted.body.author, { kind: "user" });
  assert.deepEqual(posted.body.mentions, ["sess-a"]);

  const page = await answer(await messages.GET(new Request("http://localhost/api/channels/x/messages"), params(created.id)));
  assert.deepEqual(page.body.messages.map((message) => message.author), [{ kind: "user" }]);
  assert.equal(page.body.hasMore, false);
});

test("the message route answers each refusal with its code", async () => {
  const created = store.createChannel({ name: "refusals" });

  const codes = async (body) => (await answer(await messages.POST(json("/api/channels/x/messages", "POST", body), params(created.id)))).body.code;
  assert.equal(await codes({ body: "  " }), "invalid_body");
  assert.equal(await codes({ body: "x".repeat(100_001) }), "body_too_long");
  assert.equal(await codes({ body: "hi", mentions: ["not-a-member"] }), "invalid_mentions");

  const badCursor = await answer(await messages.GET(new Request("http://localhost/api/channels/x/messages?before=later"), params(created.id)));
  assert.equal(badCursor.status, 400);
  assert.equal(badCursor.body.code, "invalid_cursor");

  store.updateChannel(created.id, { archived: true });
  const refused = await answer(await messages.POST(json("/api/channels/x/messages", "POST", { body: "too late" }), params(created.id)));
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, "channel_archived");
});

test("the members route adds, updates and removes a session", async () => {
  const created = store.createChannel({ name: "membership" });
  const add = (body) => members.POST(json("/api/channels/x/members", "POST", body), params(created.id));

  const added = await answer(await add({ sessionId: "sess-a" }));
  assert.deepEqual(added, { status: 201, body: { channelId: created.id, sessionId: "sess-a", wakeMode: "mention", addedAt: added.body.addedAt } });
  assert.equal((await answer(await add({ sessionId: "sess-a" }))).body.code, "member_exists");
  assert.equal((await answer(await add({ sessionId: "" }))).body.code, "invalid_session");
  assert.equal((await answer(await add({ sessionId: "sess-b", wakeMode: "shout" }))).body.code, "invalid_wake_mode");

  const updated = await answer(await members.PATCH(json("/api/channels/x/members", "PATCH", { sessionId: "sess-a", wakeMode: "all" }), params(created.id)));
  assert.equal(updated.body.wakeMode, "all");
  const missing = await answer(await members.PATCH(json("/api/channels/x/members", "PATCH", { sessionId: "sess-z", wakeMode: "all" }), params(created.id)));
  assert.deepEqual([missing.status, missing.body.code], [404, "member_not_found"]);

  const removed = await members.DELETE(new Request("http://localhost/api/channels/x/members?sessionId=sess-a"), params(created.id));
  assert.equal(removed.status, 204);
  assert.deepEqual(store.listMembers(created.id), []);
  assert.equal((await answer(await members.DELETE(new Request("http://localhost/api/channels/x/members"), params(created.id)))).body.code, "invalid_session");
});

test("posting over the route announces the message before the list that counts it", async (t) => {
  const created = store.createChannel({ name: "frames" });
  const seen = [];
  t.after(store.onChannelsEvent((event) => seen.push(event)));

  const posted = await answer(await messages.POST(json("/api/channels/x/messages", "POST", { body: "hello" }), params(created.id)));
  assert.deepEqual(seen.map((event) => event.type), ["channel-message", "channels"]);
  assert.equal(seen[0].message.id, posted.body.id);
  // The user has seen what they posted: the snapshot already carries the moved cursor.
  assert.equal(seen[1].channels.find((summary) => summary.id === created.id).lastReadId, posted.body.id);
});
