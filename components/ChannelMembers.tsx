"use client";

import { useMemo, useState } from "react";
import { Search, UserMinus, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { HostRow } from "@/lib/hosts/hub";
import type { ChannelMember, WakeMode } from "@/lib/channels/types";
import { WAKE_MODES } from "@/lib/channels/types";
import type { SessionDirectory } from "@/hooks/useSessionDirectory";
import { addChannelMember, removeChannelMember, setChannelMemberWakeMode } from "@/hooks/useChannels";
import { hostLabel, sessionDisplayName, workspaceName } from "./Channel-helpers";
import { ThemedSelect } from "./ui/primitives";
import { toast } from "./ui/toast";

/**
 * The channel's member panel: who is in the room, how each member is woken (step 2 acts on the
 * mode; step 1 stores it), and who can be added. Members are session ids, so a session the list no
 * longer knows still shows — with its id — and can be removed.
 */
export function ChannelMembers({ channelId, members, directory, hosts, fullWidth, onClose }: {
  channelId: number;
  members: readonly ChannelMember[];
  directory: SessionDirectory;
  hosts: readonly HostRow[] | null;
  /** On a phone the panel is the whole pane rather than a column beside the history. */
  fullWidth?: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const memberIds = useMemo(() => new Set(members.map((member) => member.sessionId)), [members]);
  const candidates = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return directory.sessions
      .filter((session) => !memberIds.has(session.id))
      .filter((session) => needle.length === 0
        || sessionDisplayName(session).toLowerCase().includes(needle)
        || session.cwd.toLowerCase().includes(needle))
      .slice(0, 20);
  }, [directory.sessions, memberIds, search]);

  const run = (sessionId: string, action: Promise<unknown>) => {
    setBusy(sessionId);
    action
      .catch((failure: unknown) => toast.error(failure instanceof Error ? failure.message : String(failure)))
      .finally(() => setBusy((current) => (current === sessionId ? null : current)));
  };

  return (
    <aside
      aria-label={t("channels.membersPanel")}
      style={{
        display: "flex",
        flexDirection: "column",
        width: fullWidth ? "100%" : 280,
        flex: fullWidth ? 1 : undefined,
        flexShrink: 0,
        minHeight: 0,
        borderLeft: fullWidth ? "none" : "1px solid var(--border)",
        background: "var(--bg-panel)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", borderBottom: "1px solid var(--border)" }}>
        <span style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: 600, color: "var(--text)" }}>{t("channels.membersPanel")}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("channels.closeMembers")}
          title={t("channels.closeMembers")}
          className="ui-focus-ring"
          style={{ display: "inline-flex", border: "none", background: "none", color: "var(--text-dim)", cursor: "pointer" }}
        >
          <X size={14} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "8px 12px" }}>
        {members.length === 0 && (
          <p style={{ margin: "6px 0", color: "var(--text-muted)", fontSize: 12, lineHeight: 1.5 }}>{t("channels.noMembers")}</p>
        )}
        {members.map((member) => {
          const session = directory.byId.get(member.sessionId);
          const running = directory.runningIds.has(member.sessionId);
          return (
            <div key={member.sessionId} style={{ padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span
                  aria-hidden="true"
                  style={{ width: 7, height: 7, borderRadius: "50%", flexShrink: 0, background: running ? "var(--status-success)" : "var(--text-dim)" }}
                />
                <span
                  title={session ? sessionDisplayName(session) : member.sessionId}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    fontSize: 12,
                    fontWeight: 600,
                    color: session ? "var(--text)" : "var(--text-dim)",
                  }}
                >
                  {session ? sessionDisplayName(session) : member.sessionId}
                </span>
                <button
                  type="button"
                  onClick={() => run(member.sessionId, removeChannelMember(channelId, member.sessionId))}
                  disabled={busy === member.sessionId}
                  aria-label={t("channels.removeMember")}
                  title={t("channels.removeMember")}
                  className="ui-focus-ring"
                  style={{ display: "inline-flex", flexShrink: 0, border: "none", background: "none", color: "var(--text-dim)", cursor: "pointer" }}
                >
                  <UserMinus size={13} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
              <div style={{ marginTop: 2, paddingLeft: 13, color: "var(--text-dim)", fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {session
                  ? `${workspaceName(session.cwd)} · ${hostLabel(t, hosts, session.hostId)}`
                  : t("channels.sessionGone")}
              </div>
              <div style={{ marginTop: 6, paddingLeft: 13 }}>
                <ThemedSelect
                  value={member.wakeMode}
                  aria-label={t("channels.wakeMode")}
                  onChange={(next) => run(member.sessionId, setChannelMemberWakeMode(channelId, member.sessionId, next as WakeMode))}
                  options={WAKE_MODES.map((mode) => ({ value: mode, label: t(`channels.wake.${mode}`) }))}
                  style={{ width: "100%" }}
                />
                <div style={{ marginTop: 4, color: "var(--text-dim)", fontSize: 10.5, lineHeight: 1.45 }}>
                  {t(`channels.wakeHint.${member.wakeMode}`)}
                </div>
              </div>
            </div>
          );
        })}

        <div style={{ marginTop: 12 }}>
          <div style={{ marginBottom: 6, color: "var(--text-dim)", fontSize: 11, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase" }}>
            {t("channels.addSession")}
          </div>
          <div style={{ position: "relative" }}>
            <Search size={12} strokeWidth={2} aria-hidden="true" style={{ position: "absolute", top: 8, left: 8, color: "var(--text-dim)" }} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("channels.addSessionPlaceholder")}
              aria-label={t("channels.addSession")}
              style={{
                width: "100%",
                height: 28,
                boxSizing: "border-box",
                padding: "0 8px 0 24px",
                background: "var(--bg)",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius-control)",
                outline: "none",
                color: "var(--text)",
                fontSize: 12,
              }}
            />
          </div>
          <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 2 }}>
            {candidates.length === 0 && (
              <div style={{ padding: "6px 2px", color: "var(--text-dim)", fontSize: 11 }}>{t("channels.noSessionsToAdd")}</div>
            )}
            {candidates.map((session) => (
              <button
                key={session.id}
                type="button"
                disabled={busy === session.id}
                onClick={() => run(session.id, addChannelMember(channelId, session.id))}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-start",
                  gap: 1,
                  width: "100%",
                  padding: "5px 6px",
                  border: "none",
                  borderRadius: 6,
                  background: "none",
                  color: "var(--text)",
                  cursor: "pointer",
                  textAlign: "left",
                }}
                onMouseEnter={(event) => { event.currentTarget.style.background = "var(--bg-hover)"; }}
                onMouseLeave={(event) => { event.currentTarget.style.background = "none"; }}
              >
                <span style={{ maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 12 }}>
                  {sessionDisplayName(session)}
                </span>
                <span style={{ maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--text-dim)", fontSize: 10.5 }}>
                  {workspaceName(session.cwd)} · {hostLabel(t, hosts, session.hostId)}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}
