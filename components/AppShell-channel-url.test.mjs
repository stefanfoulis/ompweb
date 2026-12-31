import "../tests/setup-dom.mjs";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { createElement } from "react";
const { act, cleanup, render, screen, waitFor } = await import("@testing-library/react/pure.js");

const { AppShell } = await import("./AppShell.tsx");

const CHANNEL = {
  id: 7,
  name: "api-and-web",
  topic: "Keep the client and the API in step",
  createdAt: 1_700_000_000_000,
  archivedAt: null,
  memberCount: 1,
  lastReadId: 2,
  unread: 0,
  lastMessageId: 2,
  lastMessageAt: 1_700_000_200_000,
  members: [{ channelId: 7, sessionId: "sess-api", wakeMode: "mention", addedAt: 1_700_000_000_000 }],
};

const MESSAGES = [{
  id: 2,
  channelId: 7,
  author: { kind: "session", sessionId: "sess-api", label: "API service", hostId: "local" },
  body: "Wired it up.",
  mentions: [],
  createdAt: 1_700_000_200_000,
}];

const PROJECTS = [{ path: "/work/homelab", hostId: "local", addedAt: "2026-12-01T10:00:00.000Z" }];

const SESSIONS = [{
  path: "/sessions/api.jsonl",
  id: "sess-api",
  cwd: "/work/homelab",
  projectRoot: "/work/homelab",
  name: "API service",
  created: "2026-12-01T10:00:00.000Z",
  modified: "2026-12-01T12:00:00.000Z",
  messageCount: 4,
  firstMessage: "Build the endpoint",
}];

class FakeWorker {
  onmessage = null;
  onerror = null;
  postMessage() {}
  terminate() {}
}

class FakeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const answer = (body, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

let requested = [];
let replaced = [];
let originalReplaceState;

beforeEach(() => {
  requested = [];
  replaced = [];
  globalThis.Worker = FakeWorker;
  globalThis.ResizeObserver = FakeObserver;
  globalThis.IntersectionObserver = FakeObserver;
  window.ResizeObserver = FakeObserver;
  window.IntersectionObserver = FakeObserver;
  document.fonts = { addEventListener() {}, removeEventListener() {} };
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = function scrollIntoView() {};
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    requested.push(`${method} ${url}`);
    if (url.startsWith("/api/sessions")) return answer({ sessions: SESSIONS });
    if (url === "/api/projects") return answer({ projects: PROJECTS });
    if (url === "/api/hosts") return answer({ hosts: [{ id: "local", status: "online" }], pools: [] });
    if (url === "/api/channels") return answer({ channels: [CHANNEL] });
    if (url.startsWith("/api/channels/7/messages")) return answer({ messages: MESSAGES, hasMore: false });
    if (url.startsWith("/api/channels/7")) return answer(CHANNEL);
    return answer({});
  };
  originalReplaceState = window.history.replaceState;
  window.history.replaceState = function trackedReplaceState(state, title, url) {
    if (url !== undefined && url !== null) replaced.push(String(url));
    return originalReplaceState.call(this, state, title, url);
  };
});

afterEach(() => {
  window.history.replaceState = originalReplaceState;
  cleanup();
});

/** Mounts the shell at `search`, as a reload of that URL does. */
async function load(search) {
  originalReplaceState.call(window.history, null, "", search);
  await act(async () => { render(createElement(AppShell, { appName: "omp" })); });
  await flush();
}

test("a ?channel= deep link survives the workspace the sidebar picks once the lists load", async () => {
  await load("/?channel=7");
  assert.ok(await screen.findByRole("heading", { level: 1, name: "api-and-web" }), "the channel takes the main pane");

  // The sidebar activates the top workspace as soon as /api/projects answers,
  // and tells the shell — the moment the channel used to be dropped.
  await waitFor(() => assert.ok(requested.includes("GET /api/projects")));
  await flush();
  await flush();

  assert.match(window.location.search, /(^|[?&])channel=7($|&)/, `URL kept the channel (writes: ${replaced.join(", ")})`);
  for (const url of replaced) {
    assert.match(url, /channel=7/, `every URL written on load keeps the channel, got ${url}`);
  }
  assert.ok(screen.getByRole("heading", { level: 1, name: "api-and-web" }), "the channel still holds the main pane");
  assert.equal(screen.queryByText("What should we work on?"), null, "the new-session screen never takes over");
});

test("navigating back to a channel URL shows that channel again", async () => {
  await load("/?channel=7");
  await screen.findByRole("heading", { level: 1, name: "api-and-web" });
  await waitFor(() => assert.ok(requested.includes("GET /api/projects")));
  await flush();

  // Leaving for a session drops the channel from the URL...
  await act(async () => {
    originalReplaceState.call(window.history, null, "", "/?session=sess-api&host=local");
    window.dispatchEvent(new window.PopStateEvent("popstate"));
  });
  await flush();
  assert.equal(screen.queryByRole("heading", { level: 1, name: "api-and-web" }), null);

  // ...and coming back to it puts the channel back in the pane.
  await act(async () => {
    originalReplaceState.call(window.history, null, "", "/?channel=7");
    window.dispatchEvent(new window.PopStateEvent("popstate"));
  });
  await flush();
  assert.ok(await screen.findByRole("heading", { level: 1, name: "api-and-web" }));
  assert.match(window.location.search, /channel=7/);
});
