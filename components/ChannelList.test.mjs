import "../tests/setup-dom.mjs";
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { createElement } from "react";
const { act, cleanup, fireEvent, render, screen } = await import("@testing-library/react/pure.js");

const { ChannelList } = await import("./ChannelList.tsx");
const { SidebarViewToggle } = await import("./SessionSidebar-current.tsx");
const { totalChannelUnread } = await import("../hooks/useChannels.ts");

const channel = (fields) => ({
  topic: "",
  createdAt: 1_700_000_000_000,
  archivedAt: null,
  memberCount: 1,
  lastReadId: 0,
  unread: 0,
  lastMessageId: null,
  lastMessageAt: null,
  ...fields,
});

const CHANNELS = [
  channel({ id: 1, name: "quiet", lastMessageAt: 1_700_000_900_000 }),
  channel({ id: 2, name: "needs-you", unread: 3, lastMessageAt: 1_700_000_100_000 }),
  channel({ id: 3, name: "old-work", archivedAt: 1_700_000_500_000 }),
];

afterEach(() => { cleanup(); });

const names = () => screen.getAllByRole("button")
  .map((button) => button.textContent)
  .filter((text) => text.startsWith("quiet") || text.startsWith("needs-you") || text.startsWith("old-work"));

test("unread channels lead the list and show their count; archived ones hide in their group", () => {
  render(createElement(ChannelList, {
    channels: CHANNELS,
    loaded: true,
    failed: false,
    selectedChannelId: null,
    onSelectChannel: () => {},
  }));

  assert.deepEqual(names(), ["needs-you3", "quiet"]);
  assert.ok(screen.getByLabelText("3 unread messages"));

  act(() => { fireEvent.click(screen.getByRole("button", { name: /Archived/ })); });
  assert.deepEqual(names(), ["needs-you3", "quiet", "old-work"]);
});

test("picking a channel reports its id", () => {
  const picked = [];
  render(createElement(ChannelList, {
    channels: CHANNELS,
    loaded: true,
    failed: false,
    selectedChannelId: null,
    onSelectChannel: (id) => picked.push(id),
  }));

  act(() => { fireEvent.click(screen.getByRole("button", { name: /needs-you/ })); });
  assert.deepEqual(picked, [2]);
});

test("the Channels tab badges the unread total of every channel, except while it is the open view", () => {
  assert.equal(totalChannelUnread(CHANNELS), 3);

  const { rerender } = render(createElement(SidebarViewToggle, {
    view: "current",
    channelUnread: totalChannelUnread(CHANNELS),
    onChange: () => {},
  }));
  assert.equal(screen.getByLabelText("3 unread messages").textContent, "3");

  // The view itself shows the unread channels, so the badge has nothing left to say.
  rerender(createElement(SidebarViewToggle, { view: "channels", channelUnread: 3, onChange: () => {} }));
  assert.equal(screen.queryByLabelText("3 unread messages"), null);
});
