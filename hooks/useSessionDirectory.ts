"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openEventStream } from "@/lib/event-stream";
import type { SessionInfo } from "@/lib/types";

/** Debounces a burst of frames that each ask for a refetch into one request. */
const REFRESH_DEBOUNCE_MS = 300;

export interface SessionDirectory {
  sessions: SessionInfo[];
  byId: Map<string, SessionInfo>;
  runningIds: Set<string>;
}

const NO_SESSIONS: SessionInfo[] = [];

/**
 * The session list the channel views resolve member and author ids against: the same `/api/sessions`
 * list the sidebar keeps fresh, read the same way — an initial load, revalidated with `If-None-Match`
 * only when something says the list changed, plus the shared `running` event stream for live running
 * state. A channel stores session ids, so names, workspaces and running state always come from this
 * live list rather than from what was stored at join time.
 */
export function useSessionDirectory(): SessionDirectory {
  const [sessions, setSessions] = useState<SessionInfo[]>(NO_SESSIONS);
  const [runningIds, setRunningIds] = useState<Set<string>>(() => new Set());
  const etagRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // A refresh asked for while one is already in flight is not dropped: it runs once the current one settles.
  const refreshQueuedRef = useRef(false);

  const loadSessions = useCallback(async function loadSessions(background = false): Promise<void> {
    if (background && abortRef.current) {
      refreshQueuedRef.current = true;
      return;
    }
    refreshQueuedRef.current = false;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const headers: Record<string, string> = {};
      if (etagRef.current) headers["If-None-Match"] = etagRef.current;
      const response = await fetch("/api/sessions", { headers, signal: controller.signal });
      controller.signal.throwIfAborted();
      if (response.status === 304) return;
      if (!response.ok) return;
      const data = await response.json() as { sessions?: SessionInfo[] };
      controller.signal.throwIfAborted();
      // A truncated body must not leave a validator for rows we never received.
      etagRef.current = response.headers.get("ETag");
      setSessions(Array.isArray(data.sessions) ? data.sessions : NO_SESSIONS);
    } catch {
      // Keep the last good list; the sidebar owns the load error state.
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        if (refreshQueuedRef.current) void loadSessions(true);
      }
    }
  }, []);

  useEffect(() => {
    void loadSessions(false);
    return () => abortRef.current?.abort();
  }, [loadSessions]);

  useEffect(() => {
    // Live running status and session-list invalidations arrive on the shared event stream; this
    // hook never polls while a channel stays open.
    const source = openEventStream({ kind: "running" });
    let pendingRefresh: ReturnType<typeof setTimeout> | undefined;
    const scheduleRefresh = () => {
      if (pendingRefresh) return;
      pendingRefresh = setTimeout(() => {
        pendingRefresh = undefined;
        void loadSessions(true);
      }, REFRESH_DEBOUNCE_MS);
    };

    source.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as {
          type?: string;
          runningSessionIds?: string[];
          refreshSessionList?: boolean;
        };
        if (data.type === "running") {
          setRunningIds(new Set(data.runningSessionIds ?? []));
          if (data.refreshSessionList) scheduleRefresh();
        } else if (data.type === "sessions-changed") {
          if (data.refreshSessionList) scheduleRefresh();
        }
      } catch {
        // ignore malformed frames
      }
    };

    // Long-idle recovery: while the tab is hidden the stream can die without delivering an
    // invalidation, so a returning tab refetches once on its own.
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadSessions(true);
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearTimeout(pendingRefresh);
      source.close();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadSessions]);

  const byId = useMemo(() => new Map(sessions.map((session) => [session.id, session])), [sessions]);
  return { sessions, byId, runningIds };
}
