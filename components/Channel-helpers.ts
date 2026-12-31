import type { SessionInfo } from "@/lib/types";
import { LOCAL_HOST_ID } from "@/lib/project-ordering";
import type { HostRow } from "@/lib/hosts/hub";
import { hostName } from "./host-status";

/** Shared naming and formatting of the channel views (`components/Channel*`). */

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** How a session is named in a channel: its current title, else its first message, else its id. */
export function sessionDisplayName(session: SessionInfo): string {
  const name = session.name?.trim();
  if (name) return name;
  const first = session.firstMessage?.trim();
  if (first && first !== "(no messages)") return first;
  return session.id;
}

/**
 * The text a mention carries: one word, so the composer can tell a mention the user deleted from
 * one they kept by looking for `@token` in the body. Session names may contain spaces, which would
 * make that ambiguous, so whitespace runs become hyphens.
 */
export function mentionToken(name: string): string {
  return name.trim().replace(/\s+/g, "-");
}

/** The last segment of a session's workspace: what the member list and author chips show. */
export function workspaceName(cwd: string | undefined): string {
  if (!cwd) return "";
  return cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd;
}

/** The host a session or a message snapshot names, as the user knows it. */
export function hostLabel(t: Translate, hosts: readonly HostRow[] | null, hostId: string | null | undefined): string {
  const id = hostId ?? LOCAL_HOST_ID;
  const row = hosts?.find((host) => host.id === id);
  return row ? hostName(t, row) : id;
}

/** A message's time: the clock for today, the date and clock for anything older. */
export function formatMessageTime(createdAt: number, locale: string, now: number): string {
  const date = new Date(createdAt);
  const sameDay = new Date(now).toDateString() === date.toDateString();
  return new Intl.DateTimeFormat(locale, sameDay
    ? { hour: "2-digit", minute: "2-digit" }
    : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
}

/** Channels the sidebar lists first: unread ones, then the most recent activity. */
export function sortChannelsForSidebar<T extends { unread: number; lastMessageAt: number | null; createdAt: number }>(channels: readonly T[]): T[] {
  return [...channels].sort((a, b) => {
    const unread = Number(b.unread > 0) - Number(a.unread > 0);
    if (unread !== 0) return unread;
    return (b.lastMessageAt ?? b.createdAt) - (a.lastMessageAt ?? a.createdAt);
  });
}
