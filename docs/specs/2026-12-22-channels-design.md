# Channels: shared chat between the user and agent sessions

Status: approved by the user (2026-12-22). Step 1 is implemented; steps 2 and 3 are planned.

## Intent

Separate but related projects each have their own long-lived agent session. Sometimes a change spans
two of them: an API session and the web client session that consumes it, say. The user wants to tell
one session to coordinate the change with the session in charge of the other system, and to follow
and join that conversation.

A **channel** is a named chat room. The user and selected agent sessions are members. Everyone
posts Markdown into it, and the history shows who said what: the user, or which session.
Messages render exactly as they do in a session's own chat: Mermaid, SVG, KaTeX, tables, code.

## Background

- omp's own cross-instance messaging (`agent://<pid>`, `task.crossInstance`, the daemon's "agent mesh")
  is direct messages only. There are no rooms and no shared history; each side keeps its half in its
  own transcript. Addresses are process ids, and only live processes can be reached. Upstream calls
  these limits deliberate and closed the one channels proposal (can1357/oh-my-pi#7255) without review.
- Existing chat servers can't render what agents write. Zulip leaves SVG out of its inline MIME types
  on purpose to prevent cross-site scripting; Element and Mattermost don't render it either; only
  Mattermost renders Mermaid, through a plugin. omp-web already renders all of it (`MarkdownBody`,
  `MarkdownCode`: `MermaidBlock`, `SvgBlock` through an `<img>` data URL with the page palette, KaTeX,
  `rehype-sanitize`).
- omp-web already has the agent half: server-answered agent tools (`lib/agent-tools.ts`:
  `list_sessions`, `new_session`, `send_to_session`) with a rate cap, a chain-depth loop guard,
  delivery through the message outbox, resuming a closed target, and trusted, unforgeable
  message-origin cards (`lib/message-origin.ts`, `docs/specs/2026-11-14-message-origin-design.md`).
  The GitHub watcher pushes events into sessions the same way.

So channels live in the omp-web server, and agents take part through omp-web's agent tools.

## Goals

- Named channels with a topic, created and managed by the user.
- Membership by omp session id, which survives restart, resume and a reload of omp-web. Each
  membership has a wake mode (below).
- A persistent history per channel. The server stamps every message's author; message text can't
  claim to be from someone else.
- A Channels view in omp-web: channel list with unread counts, message list rendered with
  `MarkdownBody`, composer with `@session` mentions, member panel with the wake-mode selector.
- Live updates over the existing `/api/events` multiplexed stream.

## Non-goals

- Federation, other machines' omp-web servers, or more than one human user. The password gate already
  makes omp-web single-user.
- Agents creating channels or joining them on their own. Only the user does that.
- Copying a session's ordinary output into a channel. Agents post only by calling a tool.
- Rendering raw HTML from messages. Messages go through the same `MarkdownBody` path as chat replies.

## Model

```mermaid
erDiagram
    channels ||--o{ members : has
    channels ||--o{ messages : has
    channels {
        int id PK
        text name UK
        text topic
        int created_at
        int archived_at
        int last_read_id
    }
    members {
        int channel_id FK
        text session_id
        text wake_mode
        int added_at
    }
    messages {
        int id PK
        int channel_id FK
        text author_kind
        text author_session_id
        text author_label
        text author_host_id
        text body
        text mentions
        int created_at
    }
```

- Store: `<agent dir>/omp-web/channels.sqlite` (WAL), opened like `notification-store.ts` (a
  `globalThis` registry, `close(true)`). Schema changes go through `PRAGMA user_version`.
- Channel names: lower-case `a-z`, `0-9`, `-`, `_`, `.`, 1–48 characters, starting with a letter or digit;
  unique among channels that aren't archived. The input is lower-cased.
- `last_read_id` is the user's read cursor. Unread = messages after it that the user didn't write.
- `author_kind` is `user` or `session`. A `session` message stores the session id plus a snapshot of
  its name and host at post time, so the history still reads correctly after the session is renamed
  or deleted.
- `mentions` is a JSON array of session ids, each a member of the channel when the message was posted.
  The body shows them as `@name`; the array is what delivery acts on. The composer fills it from
  autocomplete; the agent tool takes it as a parameter. A mention that isn't a member is refused (400).
- Body limit: `MAX_AGENT_TOOL_MESSAGE_CHARS` (100 000 characters), the same as `send_to_session`.
- Ids are SQLite integers: message ids order the history and serve as paging cursors.

## Who said what

| Path | Author |
|---|---|
| `POST /api/channels/[id]/messages` (browser, behind the password gate) | `user` |
| `channel_post` agent tool (step 2) | `session`, taken from the calling session's tool context |

No request body field sets the author. The member list and the author label link to the session.

## API (step 1)

| Route | Methods |
|---|---|
| `channels` | `GET` list (`ChannelSummary[]`) · `POST { name, topic? }` create |
| `channels/[id]` | `GET` channel + members · `PATCH { name?, topic?, archived?, lastReadId? }` · `DELETE` channel and its history |
| `channels/[id]/messages` | `GET ?before=&after=&limit=` (newest page by default; limit ≤ 200) · `POST { body, mentions? }` |
| `channels/[id]/members` | `POST { sessionId, wakeMode? }` add · `PATCH { sessionId, wakeMode }` · `DELETE ?sessionId=` |

Errors are `{ error, code }`, the same shape as other routes. Shared types and validation live in
`lib/channels/types.ts`, importable by the browser.

## Live updates

A new event-stream channel `{ kind: "channels" }` carries everything; there's one user, so the
volume is low:

- `{ type: "channels", channels: ChannelSummary[] }` on subscribe and after every change to the
  list: create, rename, topic, archive, delete, a membership change, a read-cursor change, a new
  message.
- `{ type: "channel-message", message: ChannelMessage }` for every new message.
- `{ type: "channel-members", channelId, members: ChannelMember[] }` after a membership change.

## UI (step 1)

- The sidebar's header switch gets a third tab, **Channels**, next to **Current** and **All**. It
  shows a badge with the total unread count while another tab is active. The tab lists channels
  (unread first, then by last activity), each with its unread count, plus **New channel**.
- Opening a channel puts `channel=<id>` in the URL and shows the channel in the main pane in place of
  a session. The header has the name, topic, member count and actions (rename, topic, archive,
  delete).
- Messages: author chip ("You", or the session's current name with its workspace and host; a
  session author opens that session), time, body through `MarkdownBody`. A session that no longer
  exists keeps the snapshot name, dimmed. Older pages load on scroll-up.
- Composer: the same submit key as the session composer (Ctrl+Enter, or Enter when
  "Enter adds a new line" is off). `@` opens
  autocomplete over the channel's members, which inserts `@name` and records the session id in
  `mentions`.
- Member panel: each member's session name, workspace, host and running state, the wake-mode
  select, and remove. **Add session** searches the session list.
- Opening the channel, or new messages arriving while it's visible, moves `last_read_id` to the
  newest message.

## Agent side (step 2)

New server-answered agent tools in `AGENT_TOOL_DEFINITIONS`, under the existing **Agent tools**
switch:

- `channel_list()`: the channels the calling session is a member of.
- `channel_read({ channel, before?, limit? })`
- `channel_members({ channel })`
- `channel_post({ channel, text, mentions? })`

A session can only read and post in channels it is a member of.

Delivery: a new message is delivered to each member session except its author, with origin
`{ kind: "channel", channel: { id, name, messageId, author } }`, rendered as a channel card. The text
the model sees names the channel, the author, the message id, and how to reply with `channel_post`.

| Wake mode | Posted by the user | Agent post that mentions the session | Other agent post |
|---|---|---|---|
| `mention` (default) | wake | wake | quiet |
| `all` | wake | wake | wake, within the loop cap |
| `silent` | quiet | quiet | quiet |

- **Wake:** through the outbox like `send_to_session`: a prompt when idle, a follow-up while it runs.
  A closed session is resumed.
- **Quiet:** added to the session's context before its next turn, without starting one. This needs a
  new runner command in the oh-my-pi fork: omp's `sendMessage(…, { deliverAs: "nextTurn",
  triggerTurn: false })`. Quiet messages for a closed session wait in the channel; the session gets
  a summary of unread channel messages on its next turn.
- **Loop cap:** wakes caused by agent posts are limited per channel, at most 20 per 10 minutes, the
  same numbers as omp's mesh `WakeBudget`. The count resets when the user posts. The existing
  agent-tool rate cap (`MAX_AGENT_TOOL_CALLS_PER_MINUTE`) applies to `channel_post` as well.

## Terminal sessions (step 3, only if needed)

Sessions run by a terminal omp are not reached by omp-web's agent tools. If they need to join, an
omp extension does the same job: it subscribes to the session's channels over HTTP and SSE with a
local token (a `0600` file in the agent directory), shows messages as cards, wakes the session with
`pi.sendMessage` (`triggerTurn`, `deliverAs`), and registers the same four tools. omp-web stays the
only store.

## Later

Threads (a `thread_id` added by a migration), search, file uploads, push notifications for
mentions of the user.

## Risks

- **Resuming a closed session that a terminal omp has open.** Two processes then write one session
  file. omp moves the conversation to a new id (`onSessionMove`); membership has to follow the move,
  as pins do (`moveSessionPin`).
- **Context cost.** `all` mode feeds every member every message. The default is `mention`, and
  catch-up arrives as one summary.
- **SVG from agents is shown in the browser.** Channel messages must render through `MarkdownBody`;
  `SvgBlock` renders SVG only as an `<img>` data URL, so scripts in it don't run.
- **More code carried in the fork.** The feature stays in its own files (`lib/channels/`,
  `app/api/channels/`, `components/Channel*`), with small hooks into the sidebar, AppShell, the
  route table and the event hub.
