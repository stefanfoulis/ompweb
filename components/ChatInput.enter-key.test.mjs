import "../tests/setup-dom.mjs";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import React, { act } from "react";
const { cleanup, fireEvent, render, screen, waitFor } = await import("@testing-library/react/pure.js");
const { default: userEvent } = await import("@testing-library/user-event");

const { ChatInput } = await import("./ChatInput.tsx");
const { clearDraft } = await import("@/lib/draft-store");
const { setEnterAddsLine } = await import("@/lib/composer-prefs");

const KEY = "enter-key-draft";
const viewport = (mobile) => {
  window.matchMedia = () => ({ matches: mobile, addEventListener() {}, removeEventListener() {} });
};
beforeEach(() => {
  viewport(false);
  // The slash menu scrolls its active row into view; jsdom has no layout.
  window.Element.prototype.scrollIntoView = () => {};
});
afterEach(() => {
  cleanup();
  clearDraft(KEY);
  localStorage.clear();
  delete window.matchMedia;
});

function renderComposer(props = {}) {
  const calls = [];
  const record = (name) => async (text) => { calls.push([name, text]); return name === "onSend" ? { status: "accepted" } : true; };
  render(React.createElement(ChatInput, {
    draftKey: KEY,
    isStreaming: false,
    onAbort() {},
    onSend: record("onSend"),
    onSteer: record("onSteer"),
    onFollowUp: record("onFollowUp"),
    ...props,
  }));
  return { calls, textbox: screen.getByRole("textbox") };
}

/** Fires a keydown; false means the composer took the key from the browser. */
async function press(element, init) {
  let allowed;
  await act(async () => { allowed = fireEvent.keyDown(element, { key: "Enter", ...init }); });
  return allowed;
}

test("by default Enter and Shift+Enter add a line and do not send", async () => {
  const user = userEvent.setup();
  const { calls, textbox } = renderComposer();
  await user.type(textbox, "one{Enter}two{Shift>}{Enter}{/Shift}three");
  assert.equal(textbox.value, "one\ntwo\nthree");
  assert.equal(await press(textbox), true);
  assert.equal(await press(textbox, { shiftKey: true, ctrlKey: true }), true);
  assert.deepEqual(calls, []);
});

for (const [name, modifier] of [["Ctrl", "ctrlKey"], ["Cmd", "metaKey"]]) {
  test(`${name}+Enter sends`, async () => {
    const user = userEvent.setup();
    const { calls, textbox } = renderComposer();
    await user.type(textbox, "hello");
    assert.equal(await press(textbox, { [modifier]: true }), false);
    await waitFor(() => assert.deepEqual(calls, [["onSend", "hello"]]));
  });
}

test("Ctrl+Enter during a run queues a follow-up", async () => {
  const user = userEvent.setup();
  const { calls, textbox } = renderComposer({ isStreaming: true });
  await user.type(textbox, "next");
  await press(textbox, { ctrlKey: true });
  await waitFor(() => assert.deepEqual(calls, [["onFollowUp", "next"]]));
});

const slashCommands = [{ name: "review", source: "prompt" }];

test("Enter accepts the highlighted slash command", async () => {
  const user = userEvent.setup();
  const { calls, textbox } = renderComposer({ slashCommands });
  await user.type(textbox, "/rev");
  assert.equal(await press(textbox), false);
  assert.equal(textbox.value, "/review ");
  assert.deepEqual(calls, []);
});

test("Ctrl+Enter sends the typed text instead of accepting a slash command", async () => {
  const user = userEvent.setup();
  const { calls, textbox } = renderComposer({ slashCommands });
  await user.type(textbox, "/rev");
  await press(textbox, { ctrlKey: true });
  await waitFor(() => assert.deepEqual(calls, [["onSend", "/rev"]]));
});

test("an Enter that belongs to IME composition neither sends nor adds a stray line", async () => {
  const user = userEvent.setup();
  const { calls, textbox } = renderComposer();
  await user.type(textbox, "nihon");
  fireEvent.compositionStart(textbox);
  await press(textbox, { keyCode: 229 });
  await press(textbox, { ctrlKey: true, keyCode: 229 });
  fireEvent.compositionEnd(textbox);
  // Safari delivers the committing Enter after compositionend; letting it
  // through would append a newline to the committed text.
  assert.equal(await press(textbox), false);
  assert.equal(await press(textbox, { ctrlKey: true }), false);
  assert.deepEqual(calls, []);
});

test("on the mobile breakpoint Ctrl+Enter sends, while Enter adds a line even with the setting off", async () => {
  viewport(true);
  setEnterAddsLine(false);
  const user = userEvent.setup();
  const { calls, textbox } = renderComposer();
  await user.type(textbox, "hello{Enter}");
  assert.equal(textbox.value, "hello\n");
  assert.deepEqual(calls, []);
  await press(textbox, { ctrlKey: true });
  await waitFor(() => assert.deepEqual(calls, [["onSend", "hello"]]));
});

test("turning the setting off makes Enter send, and the Send tooltip follows", async () => {
  const user = userEvent.setup();
  const { calls, textbox } = renderComposer();
  const send = screen.getByRole("button", { name: "Send" });
  assert.equal(send.title, "Send (Ctrl+Enter)");
  act(() => setEnterAddsLine(false));
  assert.equal(send.title, "Send (Enter)");
  await user.type(textbox, "hello{Enter}");
  await waitFor(() => assert.deepEqual(calls, [["onSend", "hello"]]));
});
