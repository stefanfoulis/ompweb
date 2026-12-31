"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { openEventStream } from "@/lib/event-stream";
import { formatApiError, type ApiErrorPayload } from "@/lib/i18n/api-error";
import {
  MAX_CHANNEL_PAGE,
  type ChannelDetail,
  type ChannelMember,
  type ChannelMessage,
  type ChannelMessagePage,
  type ChannelSummary,
  type ChannelsEvent,
  type WakeMode,
} from "@/lib/channels/types";

/**
 * Browser side of channels (`docs/specs/2026-12-22-channels-design.md`): the REST calls of
 * `/api/channels`, the channel list fed by the `{ kind: "channels" }` event-stream channel, and one
 * channel's messages and members.
 *
 * The stream is the source of truth for everything the server pushes (list, new messages,
 * membership); REST is used for the mutations, for paging older messages, and for the first page
 * of an opened channel.
 */

/** A refused channel request. `message` is already localized, `code` is the route's `ChannelErrorCode`. */
export class ChannelRequestError extends Error {
  readonly code: string | undefined;

  constructor(payload: ApiErrorPayload) {
    super(formatApiError(payload));
    this.name = "ChannelRequestError";
    this.code = payload.code;
  }
}

async function channelRequest<T>(path: string, init?: RequestInit & { body?: string }): Promise<T> {
  const response = await fetch(path, init?.body === undefined
    ? init
    : { ...init, headers: { "Content-Type": "application/json", ...init.headers } });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as ApiErrorPayload | null;
    throw new ChannelRequestError(payload?.code || payload?.error ? payload : { error: `HTTP ${response.status}` });
  }
  // 204: delete and member removal answer without a body.
  if (response.status === 204) return undefined as T;
  return await response.json() as T;
}

export function createChannel(name: string, topic: string): Promise<ChannelDetail> {
  return channelRequest<ChannelDetail>("/api/channels", { method: "POST", body: JSON.stringify({ name, topic }) });
}

export function fetchChannel(channelId: number): Promise<ChannelDetail> {
  return channelRequest<ChannelDetail>(`/api/channels/${channelId}`);
}

export function patchChannel(
  channelId: number,
  patch: { name?: string; topic?: string; archived?: boolean; lastReadId?: number },
): Promise<ChannelDetail> {
  return channelRequest<ChannelDetail>(`/api/channels/${channelId}`, { method: "PATCH", body: JSON.stringify(patch) });
}

export function deleteChannel(channelId: number): Promise<void> {
  return channelRequest<void>(`/api/channels/${channelId}`, { method: "DELETE" });
}

export function addChannelMember(channelId: number, sessionId: string, wakeMode?: WakeMode): Promise<ChannelMember> {
  return channelRequest<ChannelMember>(`/api/channels/${channelId}/members`, {
    method: "POST",
    body: JSON.stringify(wakeMode ? { sessionId, wakeMode } : { sessionId }),
  });
}

export function setChannelMemberWakeMode(channelId: number, sessionId: string, wakeMode: WakeMode): Promise<ChannelMember> {
  return channelRequest<ChannelMember>(`/api/channels/${channelId}/members`, {
    method: "PATCH",
    body: JSON.stringify({ sessionId, wakeMode }),
  });
}

export function removeChannelMember(channelId: number, sessionId: string): Promise<void> {
  return channelRequest<void>(`/api/channels/${channelId}/members?sessionId=${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  });
}

export function postChannelMessage(channelId: number, body: string, mentions: string[]): Promise<ChannelMessage> {
  return channelRequest<ChannelMessage>(`/api/channels/${channelId}/messages`, {
    method: "POST",
    body: JSON.stringify({ body, mentions }),
  });
}

export function fetchChannelMessages(
  channelId: number,
  cursor: { before?: number; after?: number; limit?: number } = {},
): Promise<ChannelMessagePage> {
  const query = new URLSearchParams();
  if (cursor.before !== undefined) query.set("before", String(cursor.before));
  if (cursor.after !== undefined) query.set("after", String(cursor.after));
  if (cursor.limit !== undefined) query.set("limit", String(cursor.limit));
  const suffix = query.size > 0 ? `?${query}` : "";
  return channelRequest<ChannelMessagePage>(`/api/channels/${channelId}/messages${suffix}`);
}

function parseChannelsEvent(data: string): ChannelsEvent | null {
  try {
    const frame = JSON.parse(data) as ChannelsEvent;
    if (frame && typeof frame === "object" && typeof frame.type === "string") return frame;
  } catch {
    // A malformed frame is skipped; the next change sends a full list.
  }
  return null;
}

const NO_CHANNELS: ChannelSummary[] = [];

/** Unread messages across every channel: what the sidebar badges while another view is shown. */
export function totalChannelUnread(channels: readonly ChannelSummary[]): number {
  return channels.reduce((sum, channel) => sum + channel.unread, 0);
}

/**
 * The channel list, as the server orders it, kept current by the `channels` snapshot the stream
 * sends on subscribe and after every change. `loaded` separates "no channels yet" from "the first
 * snapshot has not arrived".
 */
export function useChannelList(): { channels: ChannelSummary[]; loaded: boolean; failed: boolean } {
  const [channels, setChannels] = useState<ChannelSummary[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const stream = openEventStream({ kind: "channels" });
    stream.onmessage = (event) => {
      const frame = parseChannelsEvent(event.data);
      if (frame?.type !== "channels") return;
      setChannels(frame.channels);
      setFailed(false);
    };
    stream.onerror = () => setFailed(true);
    return () => stream.close();
  }, []);

  return { channels: channels ?? NO_CHANNELS, loaded: channels !== null, failed };
}

export interface ChannelThread {
  /** The channel with its members; null until the first load, or once the channel is gone. */
  detail: ChannelDetail | null;
  messages: ChannelMessage[];
  /** Older messages exist before the first one held. */
  hasMore: boolean;
  loading: boolean;
  loadingOlder: boolean;
  /** The channel was deleted (or never existed): the view says so instead of showing an empty room. */
  missing: boolean;
  error: string | null;
  loadOlder: () => void;
  reload: () => void;
}

const NO_MESSAGES: ChannelMessage[] = [];

function withMessage(messages: ChannelMessage[], message: ChannelMessage): ChannelMessage[] {
  if (messages.some((entry) => entry.id === message.id)) return messages;
  // Ids grow with time, so a frame that overtook an older one still lands in order.
  const at = messages.findIndex((entry) => entry.id > message.id);
  if (at < 0) return [...messages, message];
  return [...messages.slice(0, at), message, ...messages.slice(at)];
}

/**
 * One channel's history and members: the newest page on open, older pages through `loadOlder`, and
 * every later change from the stream. A reconnect asks for everything after the newest message held
 * (`after=`), so a gap while the socket was down is filled without reloading the page.
 *
 * Opening the channel, and every message arriving while this tab is visible, move the user's read
 * cursor to the newest message: a channel on screen is never unread.
 */
export function useChannelThread(channelId: number | null): ChannelThread {
  const [detail, setDetail] = useState<ChannelDetail | null>(null);
  const [messages, setMessages] = useState<ChannelMessage[]>(NO_MESSAGES);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(channelId !== null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // Answers of an earlier channel, or of a superseded load, must not land in the current view.
  const loadRef = useRef(0);
  const loadedRef = useRef(false);
  const newestRef = useRef(0);
  const oldestRef = useRef(0);
  const markedReadRef = useRef(0);

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);

  useEffect(() => {
    loadRef.current += 1;
    const load = loadRef.current;
    loadedRef.current = false;
    newestRef.current = 0;
    oldestRef.current = 0;
    markedReadRef.current = 0;
    setDetail(null);
    setMessages(NO_MESSAGES);
    setHasMore(false);
    setMissing(false);
    setError(null);
    if (channelId === null) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void (async () => {
      try {
        const [channel, page] = await Promise.all([fetchChannel(channelId), fetchChannelMessages(channelId)]);
        if (loadRef.current !== load) return;
        setDetail(channel);
        setMessages(page.messages);
        setHasMore(page.hasMore);
        newestRef.current = page.messages.at(-1)?.id ?? 0;
        oldestRef.current = page.messages[0]?.id ?? 0;
        loadedRef.current = true;
        setLoading(false);
      } catch (failure) {
        if (loadRef.current !== load) return;
        setLoading(false);
        if (failure instanceof ChannelRequestError && failure.code === "channel_not_found") setMissing(true);
        else setError(failure instanceof Error ? failure.message : String(failure));
      }
    })();
  }, [channelId, reloadKey]);

  useEffect(() => {
    if (channelId === null) return;
    const stream = openEventStream({ kind: "channels" });
    // The first open is the subscription this mount makes; every later one follows a reconnect,
    // which may have dropped frames.
    let opened = false;
    stream.onopen = () => {
      const newest = newestRef.current;
      if (!opened) {
        opened = true;
        return;
      }
      if (newest === 0) return;
      void (async () => {
        try {
          let after = newest;
          for (;;) {
            const page = await fetchChannelMessages(channelId, { after, limit: MAX_CHANNEL_PAGE });
            if (page.messages.length === 0) return;
            const last = page.messages.at(-1);
            if (!last) return;
            setMessages((current) => page.messages.reduce(withMessage, current));
            if (last.id > newestRef.current) newestRef.current = last.id;
            if (page.messages.length < MAX_CHANNEL_PAGE) return;
            after = last.id;
          }
        } catch {
          // The channel keeps what it has; the next reconnect, or a reload, catches up.
        }
      })();
    };
    stream.onmessage = (event) => {
      const frame = parseChannelsEvent(event.data);
      if (!frame) return;
      if (frame.type === "channel-message") {
        if (frame.message.channelId !== channelId) return;
        if (frame.message.id > newestRef.current) newestRef.current = frame.message.id;
        setMessages((current) => withMessage(current, frame.message));
        return;
      }
      if (frame.type === "channel-members") {
        if (frame.channelId !== channelId) return;
        setDetail((current) => current ? { ...current, members: frame.members, memberCount: frame.members.length } : current);
        return;
      }
      // The list carries the channel's own fields: a rename, a topic, archiving, the read cursor.
      const summary = frame.channels.find((entry) => entry.id === channelId);
      if (!summary) {
        // Gone from the list means deleted — but only once this view has loaded the channel: an
        // earlier snapshot says nothing about a channel whose first fetch is still in flight.
        if (loadedRef.current) setMissing(true);
        return;
      }
      setDetail((current) => (current ? { ...summary, members: current.members } : current));
    };
    return () => stream.close();
  }, [channelId]);

  // The read cursor follows the newest message the user can see here.
  const newestId = messages.at(-1)?.id ?? 0;
  useEffect(() => {
    if (channelId === null || newestId === 0) return;
    const mark = () => {
      if (document.visibilityState !== "visible") return;
      if (markedReadRef.current >= newestId) return;
      markedReadRef.current = newestId;
      patchChannel(channelId, { lastReadId: newestId }).catch(() => {
        // Let the next message, or reopening the channel, try again.
        markedReadRef.current = 0;
      });
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [channelId, newestId]);

  const loadOlder = useCallback(() => {
    const oldest = oldestRef.current;
    if (channelId === null || oldest === 0 || loadingOlder || !hasMore) return;
    const load = loadRef.current;
    setLoadingOlder(true);
    void (async () => {
      try {
        const page = await fetchChannelMessages(channelId, { before: oldest });
        if (loadRef.current !== load) return;
        setMessages((current) => page.messages.reduce(withMessage, current));
        setHasMore(page.hasMore);
        if (page.messages[0]) oldestRef.current = page.messages[0].id;
      } catch {
        // Keep what is shown; the scroll handler may ask again.
      } finally {
        if (loadRef.current === load) setLoadingOlder(false);
      }
    })();
  }, [channelId, hasMore, loadingOlder]);

  return { detail, messages, hasMore, loading, loadingOlder, missing, error, loadOlder, reload };
}
