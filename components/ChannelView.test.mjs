import "../tests/setup-dom.mjs";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { createElement } from "react";
const { act, cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react/pure.js");

const { ChannelView } = await import("./ChannelView.tsx");

const workers = [];
class FakeWorker {
  onmessage = null;
  onerror = null;
  posted = [];
  constructor() { workers.push(this); }
  postMessage(message) { this.posted.push(message); }
}

const CHANNEL = {
  id: 7,
  name: "api-and-web",
  topic: "Keep the client and the API in step",
  createdAt: 1_700_000_000_000,
  archivedAt: null,
  memberCount: 2,
  lastReadId: 0,
  unread: 0,
  lastMessageId: 2,
  lastMessageAt: 1_700_000_200_000,
  members: [
    { channelId: 7, sessionId: "sess-api", wakeMode: "mention", addedAt: 1_700_000_000_000 },
    { channelId: 7, sessionId: "sess-gone", wakeMode: "all", addedAt: 1_700_000_000_000 },
  ],
};

const MESSAGES = [
  {
    id: 1,
    channelId: 7,
    author: { kind: "session", sessionId: "sess-api", label: "Old API name", hostId: "local" },
    body: "Shipped the endpoint.",
    mentions: [],
    createdAt: 1_700_000_100_000,
  },
  {
    id: 2,
    channelId: 7,
    author: { kind: "session", sessionId: "sess-gone", label: "Retired session", hostId: "local" },
    body: "Wired it up.",
    mentions: [],
    createdAt: 1_700_000_200_000,
  },
];

const SESSIONS = [{
  path: "/sessions/api.jsonl",
  id: "sess-api",
  cwd: "/work/api",
  name: "API service",
  created: "2026-12-01T10:00:00.000Z",
  modified: "2026-12-01T12:00:00.000Z",
  messageCount: 4,
  firstMessage: "Build the endpoint",
}];

let calls = [];
let posted = 0;

const answer = (body, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });

beforeEach(() => {
  workers.length = 0;
  calls = [];
  posted = 0;
  globalThis.Worker = FakeWorker;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });
    if (url === "/api/sessions") return answer({ sessions: SESSIONS });
    if (url === "/api/hosts") return answer({ hosts: [], pools: [] });
    if (url.startsWith("/api/channels/7/messages") && method === "GET") {
      return answer({ messages: MESSAGES, hasMore: false });
    }
    if (url === "/api/channels/7/messages" && method === "POST") {
      posted += 1;
      return answer({
        id: 2 + posted,
        channelId: 7,
        author: { kind: "user" },
        body: init.body ? JSON.parse(init.body).body : "",
        mentions: init.body ? JSON.parse(init.body).mentions : [],
        createdAt: 1_700_000_300_000,
      }, 201);
    }
    if (url === "/api/channels/7") return answer(CHANNEL);
    throw new Error(`unexpected request ${method} ${url}`);
  };
});

afterEach(() => { cleanup(); });

const mount = async () => {
  render(createElement(ChannelView, { channelId: 7, onChannelGone: () => {} }));
  await waitFor(() => assert.ok(screen.getByText("Shipped the endpoint.")));
};

const composer = () => screen.getByLabelText("Channel message");

/** Types into the composer the way a user does: value plus where the caret ended up. */
const type = (value, caret = value.length) => {
  act(() => { fireEvent.change(composer(), { target: { value, selectionStart: caret, selectionEnd: caret } }); });
};

const lastPost = () => calls.findLast((call) => call.method === "POST");

test("a session author shows its current name, a deleted one its dimmed snapshot label", async () => {
  await mount();

  // The session still exists: its name comes from the session list, not from the stored label.
  const author = screen.getByRole("button", { name: "API service" });
  assert.equal(screen.queryByText("Old API name"), null);
  assert.match(author.closest("article").textContent, /api · local/);

  // The session is gone: only the snapshot the message kept is left.
  const gone = screen.getByText("Retired session");
  assert.equal(gone.style.fontStyle, "italic");
});

test("Ctrl+Enter posts the message and clears the composer; Enter is left to add a line", async () => {
  await mount();
  type("Ready to merge.");
  let allowed;
  act(() => { allowed = fireEvent.keyDown(composer(), { key: "Enter" }); });
  assert.equal(allowed, true);
  assert.equal(lastPost(), undefined);
  act(() => { fireEvent.keyDown(composer(), { key: "Enter", ctrlKey: true }); });

  await waitFor(() => assert.ok(lastPost()));
  assert.deepEqual(lastPost().body, { body: "Ready to merge.", mentions: [] });
  await waitFor(() => assert.equal(composer().value, ""));
});

test("a mention records the session id it inserted", async () => {
  await mount();
  type("@API");
  const option = await waitFor(() => screen.getByRole("option", { name: /@API-service/ }));
  act(() => { fireEvent.mouseDown(option); });
  await waitFor(() => assert.equal(composer().value, "@API-service "));

  type("@API-service ship it");
  act(() => { fireEvent.keyDown(composer(), { key: "Enter", ctrlKey: true }); });

  await waitFor(() => assert.ok(lastPost()));
  assert.deepEqual(lastPost().body, { body: "@API-service ship it", mentions: ["sess-api"] });
});

test("a mention whose text the user deleted again is not sent", async () => {
  await mount();
  type("@API");
  const option = await waitFor(() => screen.getByRole("option", { name: /@API-service/ }));
  act(() => { fireEvent.mouseDown(option); });
  await waitFor(() => assert.equal(composer().value, "@API-service "));

  // The user removes the mention text before sending.
  type("ship it");
  act(() => { fireEvent.keyDown(composer(), { key: "Enter", ctrlKey: true }); });

  await waitFor(() => assert.ok(lastPost()));
  assert.deepEqual(lastPost().body, { body: "ship it", mentions: [] });
});

test("opening a channel moves the read cursor to its newest message", async () => {
  await mount();
  await waitFor(() => {
    const patch = calls.findLast((call) => call.method === "PATCH");
    assert.deepEqual(patch?.body, { lastReadId: 2 });
  });
});
