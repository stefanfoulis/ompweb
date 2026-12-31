"use client";

import { memo, useCallback, useSyncExternalStore } from "react";
import type { ExitedRpcSession, SessionInfo } from "@/lib/types";
import { useI18n } from "@/lib/i18n";
import { SIDEBAR_BUTTON_TRANSITION } from "./SessionSidebar-chrome";
import { projectLabel } from "./SessionSidebar-helpers";
import { SessionItem } from "./SessionSidebar-rows";

/**
 * The sidebar's flat "Current" list, as opposed to the "All" view's workspace
 * tree (which carries upstream's Pinned group).
 *
 * A session is current when it is pinned (server-side, shared by every
 * browser), running (which covers a turn waiting on a question — the turn is
 * still in progress), unread (it finished while the user was elsewhere), or
 * recently completed — the same set and limit All's "Show running sessions
 * only" filter adds (`effectiveRecentCompletedSet`, computed once in
 * SessionSidebar and passed down here).
 * Forks are listed next to their parents instead of nested, so each row names
 * its own workspace.
 */

export type SidebarView = "current" | "all" | "channels";

const SIDEBAR_VIEW_STORAGE_KEY = "omp-web:sidebar-view";

const viewListeners = new Set<() => void>();

function subscribeSidebarView(onChange: () => void): () => void {
  viewListeners.add(onChange);
  return () => {
    viewListeners.delete(onChange);
  };
}

/** The stored view; "all" (the workspace tree) whenever nothing usable is stored. */
function storedSidebarView(): SidebarView {
  try {
    const stored = window.localStorage.getItem(SIDEBAR_VIEW_STORAGE_KEY);
    return stored === "current" || stored === "channels" ? stored : "all";
  } catch {
    return "all";
  }
}

function serverSidebarView(): SidebarView {
  return "all";
}

/**
 * The active view and a setter that persists it, per browser.
 *
 * An external store rather than state seeded from localStorage: the server
 * cannot know the stored choice, and a seeded `useState` would leave the
 * server's markup (the toggle's pressed button) next to a list the client
 * already re-rendered from storage. Here the stored value arrives as a normal
 * post-hydration render, so header and list always agree.
 */
export function useSidebarView(): [SidebarView, (view: SidebarView) => void] {
  const view = useSyncExternalStore(subscribeSidebarView, storedSidebarView, serverSidebarView);
  return [view, selectSidebarView];
}

function selectSidebarView(view: SidebarView): void {
  try {
    window.localStorage.setItem(SIDEBAR_VIEW_STORAGE_KEY, view);
  } catch {
    // ignore storage quota / privacy-mode errors
  }
  for (const listener of viewListeners) listener();
}

/**
 * The sessions the Current list shows, most recent activity first: the pinned,
 * running, unread and recently-completed ones.
 * Running sessions lead: their file's `modified` only catches up when omp
 * flushes the turn, so sorting on it alone would bury the session the user
 * is watching.
 */
export function selectCurrentSessions(
  sessions: readonly SessionInfo[],
  pinnedSessionIds: ReadonlySet<string>,
  runningSessionIds: ReadonlySet<string>,
  unreadSessionIds: ReadonlySet<string>,
  recentlyCompletedIds: ReadonlySet<string>,
): SessionInfo[] {
  const current = sessions.filter(
    (session) => pinnedSessionIds.has(session.id)
      || runningSessionIds.has(session.id)
      || unreadSessionIds.has(session.id)
      || recentlyCompletedIds.has(session.id),
  );
  return current.sort((a, b) => {
    const running = Number(runningSessionIds.has(b.id)) - Number(runningSessionIds.has(a.id));
    if (running !== 0) return running;
    return b.modified.localeCompare(a.modified);
  });
}

/** The Current / All / Channels switch, in the sidebar's section header. */
export function SidebarViewToggle({ view, channelUnread, onChange }: {
  view: SidebarView;
  /** Unread channel messages, badged on the Channels tab while another view is shown. */
  channelUnread: number;
  onChange: (view: SidebarView) => void;
}) {
  const { t, tn } = useI18n();
  return (
    <div role="group" aria-label={t("sessionSidebar.viewToggle")} style={{ display: "flex", alignItems: "center", gap: 2, minWidth: 0 }}>
      <ViewToggleButton label={t("sessionSidebar.viewCurrent")} active={view === "current"} onClick={() => onChange("current")} />
      <ViewToggleButton label={t("sessionSidebar.viewAll")} active={view === "all"} onClick={() => onChange("all")} />
      <ViewToggleButton
        label={t("sessionSidebar.viewChannels")}
        active={view === "channels"}
        onClick={() => onChange("channels")}
        badge={view === "channels" || channelUnread === 0 ? null : { count: channelUnread, label: tn("channels.unreadCount", channelUnread) }}
      />
    </div>
  );
}

function ViewToggleButton({ label, active, badge, onClick }: {
  label: string;
  active: boolean;
  badge?: { count: number; label: string } | null;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="sidebar-view-toggle-button"
      aria-pressed={active}
      onClick={onClick}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        height: 22,
        padding: "0 7px",
        flexShrink: 0,
        border: "none",
        borderRadius: "var(--radius-control)",
        background: active ? "var(--bg-hover)" : "none",
        color: active ? "var(--accent)" : "var(--text-dim)",
        cursor: "pointer",
        fontSize: 11,
        fontWeight: 600,
        letterSpacing: "0.08em",
        textTransform: "uppercase",
        transition: SIDEBAR_BUTTON_TRANSITION,
      }}
    >
      {label}
      {badge && (
        <span
          aria-label={badge.label}
          style={{
            minWidth: 15,
            padding: "0 4px",
            borderRadius: 8,
            background: "var(--accent-strong)",
            color: "var(--on-accent)",
            fontSize: 9.5,
            fontWeight: 700,
            letterSpacing: 0,
            textAlign: "center",
          }}
        >
          {badge.count}
        </span>
      )}
    </button>
  );
}

interface CurrentSessionListProps {
  /** Already filtered by the header's search. */
  sessions: readonly SessionInfo[];
  selectedSessionId: string | null;
  runningSessionIds: Set<string>;
  awaitingInputIds: Set<string>;
  unreadSessionIds: Set<string>;
  exitedSessions: Map<string, ExitedRpcSession>;
  pinnedSessionIds: Set<string>;
  /** Sessions with forks: the server refuses to archive them. */
  parentSessionIds: Set<string>;
  relativeTimeNow: number;
  /** Display name of a session's workspace (registry alias when it has one). */
  workspaceLabelFor?: (session: SessionInfo) => string;
  onSelectSession: (session: SessionInfo) => void;
  onToggleSessionPin: (session: SessionInfo, pinned: boolean) => void;
  onRenamed?: () => void;
  onSessionDeleted?: (id: string) => void;
  /** True while a filter is on: the empty state then reads as "no matches". */
  filtersActive?: boolean;
}

export function CurrentSessionList({
  sessions,
  selectedSessionId,
  runningSessionIds,
  awaitingInputIds,
  unreadSessionIds,
  exitedSessions,
  pinnedSessionIds,
  parentSessionIds,
  relativeTimeNow,
  workspaceLabelFor,
  onSelectSession,
  onToggleSessionPin,
  onRenamed,
  onSessionDeleted,
  filtersActive = false,
}: CurrentSessionListProps) {
  const { t } = useI18n();
  if (sessions.length === 0) {
    return (
      <div style={{ padding: "14px 4px", color: "var(--text-dim)", fontSize: 11.5, lineHeight: 1.5 }}>
        {filtersActive ? t("sessionSidebar.noMatches") : t("sessionSidebar.currentEmpty")}
      </div>
    );
  }
  return (
    <div>
      {sessions.map((session) => (
        <CurrentSessionRow
          key={session.id}
          session={session}
          workspaceLabel={workspaceLabelFor?.(session) ?? projectLabel(session.projectRoot || session.cwd)}
          isSelected={session.id === selectedSessionId}
          isRunning={runningSessionIds.has(session.id)}
          isAwaitingInput={awaitingInputIds.has(session.id)}
          isUnread={unreadSessionIds.has(session.id)}
          isPinned={pinnedSessionIds.has(session.id)}
          archiveBlocked={parentSessionIds.has(session.id)}
          exited={exitedSessions.get(session.id)}
          relativeTimeNow={relativeTimeNow}
          onSelectSession={onSelectSession}
          onToggleSessionPin={onToggleSessionPin}
          onRenamed={onRenamed}
          onSessionDeleted={onSessionDeleted}
        />
      ))}
    </div>
  );
}

/** Holds the per-session callbacks so SessionItem's memo check keeps working. */
const CurrentSessionRow = memo(function CurrentSessionRow({
  session,
  workspaceLabel,
  isSelected,
  isRunning,
  isAwaitingInput,
  isUnread,
  isPinned,
  archiveBlocked,
  exited,
  relativeTimeNow,
  onSelectSession,
  onToggleSessionPin,
  onRenamed,
  onSessionDeleted,
}: {
  session: SessionInfo;
  workspaceLabel: string;
  isSelected: boolean;
  isRunning: boolean;
  isAwaitingInput: boolean;
  isUnread: boolean;
  isPinned: boolean;
  archiveBlocked: boolean;
  exited?: ExitedRpcSession;
  relativeTimeNow: number;
  onSelectSession: (session: SessionInfo) => void;
  onToggleSessionPin: (session: SessionInfo, pinned: boolean) => void;
  onRenamed?: () => void;
  onSessionDeleted?: (id: string) => void;
}) {
  const handleClick = useCallback(() => {
    onSelectSession(session);
  }, [onSelectSession, session]);
  const handleDeleted = useCallback((id: string) => {
    onSessionDeleted?.(id);
  }, [onSessionDeleted]);
  const handleTogglePin = useCallback((pinned: boolean) => {
    onToggleSessionPin(session, pinned);
  }, [onToggleSessionPin, session]);
  return (
    <SessionItem
      session={session}
      workspaceLabel={workspaceLabel}
      isSelected={isSelected}
      isRunning={isRunning}
      isAwaitingInput={isAwaitingInput}
      isUnread={isUnread}
      pinned={isPinned}
      onTogglePin={handleTogglePin}
      archiveBlocked={archiveBlocked}
      exited={exited}
      relativeTimeNow={relativeTimeNow}
      onClick={handleClick}
      onRenamed={onRenamed}
      onDeleted={handleDeleted}
    />
  );
});
