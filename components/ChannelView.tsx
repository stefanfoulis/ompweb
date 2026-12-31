"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Archive, ArchiveRestore, Hash, Loader2, Pencil, Tag, Trash2, Users } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { OPEN_SESSION_EVENT } from "@/lib/notification-client";
import { useHostRows } from "@/hooks/useHostRows";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useSessionDirectory } from "@/hooks/useSessionDirectory";
import { deleteChannel, patchChannel, postChannelMessage, useChannelThread } from "@/hooks/useChannels";
import type { ChannelMessage } from "@/lib/channels/types";
import type { SessionInfo } from "@/lib/types";
import { formatMessageTime, hostLabel, sessionDisplayName, workspaceName } from "./Channel-helpers";
import { ChannelComposer, type MentionTarget } from "./ChannelComposer";
import { ChannelEditDialog } from "./ChannelEditDialog";
import { ChannelMembers } from "./ChannelMembers";
import { MarkdownBody } from "./MarkdownBody";
import { ConfirmDialog } from "./ui/field";
import { Tooltip } from "./ui/primitives";
import { toast } from "./ui/toast";

/** A reader this close to the bottom keeps following new messages. */
const FOLLOW_SLACK_PX = 64;
/** Scrolling into this much of the top asks for the previous page. */
const OLDER_TRIGGER_PX = 120;

/**
 * A channel in the main pane: its header and actions, the history oldest-first, and the composer.
 * Messages render through `MarkdownBody`, so a channel shows Mermaid, SVG and KaTeX exactly as a
 * session's chat does.
 */
export function ChannelView({ channelId, onChannelGone, onChannelName }: {
  channelId: number;
  /** The channel was deleted here or elsewhere: the shell goes back to a session view. */
  onChannelGone: () => void;
  /** The name the shell puts in the tab title; null while it is unknown. */
  onChannelName?: (name: string | null) => void;
}) {
  const { t, locale } = useI18n();
  const isMobile = useIsMobile();
  const { detail, messages, hasMore, loading, loadingOlder, missing, error, loadOlder } = useChannelThread(channelId);
  const directory = useSessionDirectory();
  const { hosts } = useHostRows();
  const [membersOpen, setMembersOpen] = useState(false);
  const [editMode, setEditMode] = useState<"rename" | "topic" | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [now] = useState(() => Date.now());

  const scrollerRef = useRef<HTMLDivElement>(null);
  // The reader was at the bottom before this render: new messages keep them there.
  const followRef = useRef(true);
  // Scroll height captured before an older page is prepended, so the view can stay where it was.
  const prependedFromRef = useRef<number | null>(null);

  useEffect(() => {
    if (missing) onChannelGone();
  }, [missing, onChannelGone]);

  useEffect(() => {
    onChannelName?.(detail?.name ?? null);
    return () => onChannelName?.(null);
  }, [detail?.name, onChannelName]);

  // Opening another channel starts at its newest message again.
  useEffect(() => {
    followRef.current = true;
    prependedFromRef.current = null;
  }, [channelId]);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const prependedFrom = prependedFromRef.current;
    if (prependedFrom !== null) {
      prependedFromRef.current = null;
      scroller.scrollTop += scroller.scrollHeight - prependedFrom;
      return;
    }
    if (followRef.current) scroller.scrollTop = scroller.scrollHeight;
  }, [messages, loading]);

  // Mermaid and SVG blocks finish rendering after the layout effect above has scrolled, so the
  // history keeps growing below a reader who was at the bottom; follow that growth too.
  const contentObserverRef = useRef<ResizeObserver | null>(null);
  const contentRef = useCallback((content: HTMLDivElement | null) => {
    contentObserverRef.current?.disconnect();
    contentObserverRef.current = null;
    if (!content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const scroller = scrollerRef.current;
      if (scroller && followRef.current && prependedFromRef.current === null) scroller.scrollTop = scroller.scrollHeight;
    });
    observer.observe(content);
    contentObserverRef.current = observer;
  }, []);

  const onScroll = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    followRef.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= FOLLOW_SLACK_PX;
    if (scroller.scrollTop <= OLDER_TRIGGER_PX && hasMore && !loadingOlder && prependedFromRef.current === null) {
      prependedFromRef.current = scroller.scrollHeight;
      loadOlder();
    }
  }, [hasMore, loadingOlder, loadOlder]);

  const archived = detail !== null && detail.archivedAt !== null;

  const mentionTargets = useMemo<MentionTarget[]>(() => (detail?.members ?? []).map((member) => {
    const session = directory.byId.get(member.sessionId);
    return {
      sessionId: member.sessionId,
      name: session ? sessionDisplayName(session) : member.sessionId,
      detail: session ? `${workspaceName(session.cwd)} · ${hostLabel(t, hosts, session.hostId)}` : t("channels.sessionGone"),
    };
  }), [detail?.members, directory.byId, hosts, t]);

  const send = useCallback(async (body: string, mentions: string[]) => {
    // Your own post always brings the history to its newest message, wherever you had scrolled.
    followRef.current = true;
    try {
      await postChannelMessage(channelId, body, mentions);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : String(failure));
      throw failure;
    }
  }, [channelId]);

  const setArchived = useCallback((next: boolean) => {
    patchChannel(channelId, { archived: next }).catch((failure: unknown) => {
      toast.error(failure instanceof Error ? failure.message : String(failure));
    });
  }, [channelId]);

  const confirmDelete = useCallback(() => {
    setDeleting(true);
    deleteChannel(channelId)
      .then(() => {
        setDeleteOpen(false);
        onChannelGone();
      })
      .catch((failure: unknown) => toast.error(failure instanceof Error ? failure.message : String(failure)))
      .finally(() => setDeleting(false));
  }, [channelId, onChannelGone]);

  if (error && !detail) {
    return (
      <div role="alert" style={{ padding: 24, color: "var(--status-error)", fontSize: 13 }}>{error}</div>
    );
  }

  return (
    <div style={{ display: "flex", flex: 1, minHeight: 0, minWidth: 0 }}>
      {/* On a phone the member panel takes the whole pane: 280px beside the history leaves
          neither readable. */}
      <div style={{ display: isMobile && membersOpen ? "none" : "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0 }}>
        <header style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 10, flexShrink: 0, padding: "10px 14px", borderBottom: "1px solid var(--border)" }}>
          <Hash size={16} strokeWidth={2} style={{ flexShrink: 0, color: "var(--accent)" }} aria-hidden="true" />
          <div style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
            <h1 className="display-serif" style={{ margin: 0, fontSize: 16, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {detail?.name ?? ""}
            </h1>
            {detail?.topic && (
              <span style={{ color: "var(--text-muted)", fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {detail.topic}
              </span>
            )}
          </div>
          {archived && (
            <span style={{ flexShrink: 0, padding: "2px 7px", borderRadius: "var(--radius-control)", background: "var(--bg-subtle)", color: "var(--text-dim)", fontSize: 10.5, fontWeight: 600, textTransform: "uppercase" }}>
              {t("channels.archivedBadge")}
            </span>
          )}
          <button
            type="button"
            onClick={() => setMembersOpen((open) => !open)}
            aria-pressed={membersOpen}
            aria-label={t("channels.members")}
            title={t("channels.members")}
            className="ui-focus-ring"
            style={{ display: "inline-flex", alignItems: "center", gap: 5, flexShrink: 0, height: 28, padding: "0 8px", border: "1px solid var(--border)", borderRadius: "var(--radius-control)", background: membersOpen ? "var(--bg-selected)" : "var(--bg-panel)", color: "var(--text-muted)", cursor: "pointer", fontSize: 12 }}
          >
            <Users size={14} strokeWidth={1.9} aria-hidden="true" />
            {detail?.memberCount ?? 0}
          </button>
          <HeaderAction label={t("channels.rename")} onClick={() => setEditMode("rename")}>
            <Pencil size={14} strokeWidth={1.9} aria-hidden="true" />
          </HeaderAction>
          <HeaderAction label={t("channels.editTopic")} onClick={() => setEditMode("topic")}>
            <Tag size={14} strokeWidth={1.9} aria-hidden="true" />
          </HeaderAction>
          <HeaderAction label={archived ? t("channels.unarchive") : t("channels.archive")} onClick={() => setArchived(!archived)}>
            {archived
              ? <ArchiveRestore size={14} strokeWidth={1.9} aria-hidden="true" />
              : <Archive size={14} strokeWidth={1.9} aria-hidden="true" />}
          </HeaderAction>
          <HeaderAction label={t("channels.delete")} danger onClick={() => setDeleteOpen(true)}>
            <Trash2 size={14} strokeWidth={1.9} aria-hidden="true" />
          </HeaderAction>
        </header>

        <div
          ref={scrollerRef}
          onScroll={onScroll}
          style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "12px 14px" }}
        >
          {(loading || loadingOlder) && (
            <div role="status" style={{ display: "flex", justifyContent: "center", padding: 8, color: "var(--text-dim)" }}>
              <Loader2 size={14} strokeWidth={2} className="animate-spin" aria-label={t("channels.loading")} />
            </div>
          )}
          {!loading && messages.length === 0 && (
            <p style={{ color: "var(--text-muted)", fontSize: 12.5, lineHeight: 1.6 }}>{t("channels.noMessages")}</p>
          )}
          <div ref={contentRef}>
            {messages.map((message) => (
              <ChannelMessageRow
                key={message.id}
                message={message}
                session={message.author.kind === "session" ? directory.byId.get(message.author.sessionId) : undefined}
                hostName={message.author.kind === "session"
                  ? hostLabel(t, hosts, directory.byId.get(message.author.sessionId)?.hostId ?? message.author.hostId)
                  : ""}
                time={formatMessageTime(message.createdAt, locale, now)}
                youLabel={t("channels.you")}
              />
            ))}
          </div>
        </div>

        <ChannelComposer
          members={mentionTargets}
          disabled={archived || detail === null}
          disabledReason={archived ? t("channels.archivedComposer") : undefined}
          onSend={send}
        />
      </div>

      {membersOpen && detail && (
        <ChannelMembers
          channelId={channelId}
          members={detail.members}
          directory={directory}
          hosts={hosts}
          fullWidth={isMobile}
          onClose={() => setMembersOpen(false)}
        />
      )}

      <ChannelEditDialog
        open={editMode !== null}
        mode={editMode ?? "rename"}
        channel={detail}
        onOpenChange={(open) => { if (!open) setEditMode(null); }}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t("channels.deleteTitle")}
        description={t("channels.deleteDescription", { name: detail?.name ?? "" })}
        confirmLabel={t("channels.delete")}
        cancelLabel={t("channels.cancel")}
        busy={deleting}
        danger
        onConfirm={confirmDelete}
      />
    </div>
  );
}

function HeaderAction({ label, danger, onClick, children }: {
  label: string;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip content={label}>
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        className="ui-focus-ring"
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: 28,
          height: 28,
          flexShrink: 0,
          border: "1px solid var(--border)",
          borderRadius: "var(--radius-control)",
          background: "var(--bg-panel)",
          color: danger ? "var(--status-error)" : "var(--text-muted)",
          cursor: "pointer",
        }}
      >
        {children}
      </button>
    </Tooltip>
  );
}

function ChannelMessageRow({ message, session, hostName, time, youLabel }: {
  message: ChannelMessage;
  /** The author's session as the list has it now; absent for the user and for a deleted session. */
  session: SessionInfo | undefined;
  hostName: string;
  time: string;
  youLabel: string;
}) {
  const author = message.author;
  const openSession = () => {
    if (author.kind !== "session") return;
    window.dispatchEvent(new CustomEvent(OPEN_SESSION_EVENT, {
      detail: { sessionId: author.sessionId, hostId: session?.hostId ?? author.hostId ?? undefined },
    }));
  };

  return (
    <article style={{ padding: "8px 0", borderBottom: "1px solid color-mix(in srgb, var(--border) 60%, transparent)" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 4, minWidth: 0 }}>
        {author.kind === "user" ? (
          <span style={{ padding: "1px 7px", borderRadius: 9, background: "var(--user-bg)", color: "var(--text)", fontSize: 11, fontWeight: 700 }}>
            {youLabel}
          </span>
        ) : session ? (
          <button
            type="button"
            onClick={openSession}
            className="ui-focus-ring"
            style={{ padding: 0, border: "none", background: "none", color: "var(--accent)", cursor: "pointer", fontSize: 11.5, fontWeight: 700 }}
          >
            {sessionDisplayName(session)}
          </button>
        ) : (
          // The session is gone: its name at post time is all the history has left.
          <span style={{ color: "var(--text-dim)", fontSize: 11.5, fontWeight: 700, fontStyle: "italic" }}>
            {author.label ?? author.sessionId}
          </span>
        )}
        {author.kind === "session" && (
          <span style={{ color: "var(--text-dim)", fontSize: 10.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
            {[session ? workspaceName(session.cwd) : null, hostName].filter(Boolean).join(" · ")}
          </span>
        )}
        <time style={{ marginLeft: "auto", flexShrink: 0, color: "var(--text-dim)", fontSize: 10.5 }} dateTime={new Date(message.createdAt).toISOString()}>
          {time}
        </time>
      </div>
      <MarkdownBody cwd={session?.cwd} sourceSessionId={author.kind === "session" ? author.sessionId : null}>
        {message.body}
      </MarkdownBody>
    </article>
  );
}
