"use client";

import { useMemo, useState } from "react";
import { Archive, ChevronDown, ChevronRight, Hash, Plus } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { ChannelSummary } from "@/lib/channels/types";
import { sortChannelsForSidebar } from "./Channel-helpers";
import { ChannelEditDialog } from "./ChannelEditDialog";
import { SIDEBAR_BUTTON_TRANSITION } from "./SessionSidebar-chrome";

/**
 * The sidebar's Channels view: unread channels first, then the most recent activity, with the
 * archived ones in a group that starts collapsed. Creating a channel opens it right away, so the
 * user lands in the room they just made.
 */
export function ChannelList({ channels, loaded, failed, selectedChannelId, onSelectChannel }: {
  channels: readonly ChannelSummary[];
  /** False until the first snapshot arrives: an empty list is not yet "no channels". */
  loaded: boolean;
  failed: boolean;
  selectedChannelId: number | null;
  onSelectChannel: (channelId: number) => void;
}) {
  const { t, tn } = useI18n();
  const [createOpen, setCreateOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);

  const { active, archived } = useMemo(() => ({
    active: sortChannelsForSidebar(channels.filter((channel) => channel.archivedAt === null)),
    archived: sortChannelsForSidebar(channels.filter((channel) => channel.archivedAt !== null)),
  }), [channels]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <button
        type="button"
        onClick={() => setCreateOpen(true)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 7,
          width: "100%",
          minHeight: 32,
          padding: "0 8px",
          border: "1px dashed var(--border)",
          borderRadius: "var(--radius-control)",
          background: "none",
          color: "var(--text-muted)",
          cursor: "pointer",
          fontSize: 12,
          fontWeight: 600,
          textAlign: "left",
          transition: SIDEBAR_BUTTON_TRANSITION,
        }}
        onMouseEnter={(event) => { event.currentTarget.style.background = "var(--bg-hover)"; event.currentTarget.style.color = "var(--text)"; }}
        onMouseLeave={(event) => { event.currentTarget.style.background = "none"; event.currentTarget.style.color = "var(--text-muted)"; }}
      >
        <Plus size={14} strokeWidth={2} style={{ color: "var(--accent)", flexShrink: 0 }} aria-hidden="true" />
        {t("channels.newChannel")}
      </button>

      {failed && (
        <div role="status" style={{ padding: "8px 4px", color: "var(--text-dim)", fontSize: 11.5, lineHeight: 1.5 }}>
          {t("channels.listUnavailable")}
        </div>
      )}
      {loaded && !failed && active.length === 0 && archived.length === 0 && (
        <div style={{ padding: "10px 4px", color: "var(--text-muted)", fontSize: 12, lineHeight: 1.5 }}>
          {t("channels.empty")}
        </div>
      )}

      {active.map((channel) => (
        <ChannelRow
          key={channel.id}
          channel={channel}
          selected={channel.id === selectedChannelId}
          onSelect={onSelectChannel}
          unreadLabel={tn("channels.unreadCount", channel.unread)}
        />
      ))}

      {archived.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setArchivedOpen((open) => !open)}
            aria-expanded={archivedOpen}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 5,
              width: "100%",
              minHeight: 28,
              marginTop: 6,
              padding: "0 4px",
              border: "none",
              background: "none",
              color: "var(--text-dim)",
              cursor: "pointer",
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
              textAlign: "left",
            }}
          >
            {archivedOpen
              ? <ChevronDown size={12} strokeWidth={2} aria-hidden="true" />
              : <ChevronRight size={12} strokeWidth={2} aria-hidden="true" />}
            <Archive size={11} strokeWidth={2} aria-hidden="true" />
            <span style={{ flex: 1, minWidth: 0 }}>{t("channels.archivedGroup")}</span>
            <span>{archived.length}</span>
          </button>
          {archivedOpen && archived.map((channel) => (
            <ChannelRow
              key={channel.id}
              channel={channel}
              selected={channel.id === selectedChannelId}
              onSelect={onSelectChannel}
              unreadLabel={tn("channels.unreadCount", channel.unread)}
              dimmed
            />
          ))}
        </>
      )}

      <ChannelEditDialog
        open={createOpen}
        mode="create"
        onOpenChange={setCreateOpen}
        onSaved={(channel) => onSelectChannel(channel.id)}
      />
    </div>
  );
}

function ChannelRow({ channel, selected, dimmed, unreadLabel, onSelect }: {
  channel: ChannelSummary;
  selected: boolean;
  dimmed?: boolean;
  unreadLabel: string;
  onSelect: (channelId: number) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(channel.id)}
      aria-current={selected ? "true" : undefined}
      title={channel.topic || channel.name}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 7,
        width: "100%",
        minHeight: 32,
        padding: "0 8px",
        border: "none",
        borderRadius: "var(--radius-control)",
        background: selected ? "var(--bg-selected)" : "none",
        color: selected ? "var(--text)" : "var(--text-muted)",
        cursor: "pointer",
        textAlign: "left",
        opacity: dimmed ? 0.65 : 1,
        transition: SIDEBAR_BUTTON_TRANSITION,
      }}
      onMouseEnter={(event) => { if (!selected) event.currentTarget.style.background = "var(--bg-hover)"; }}
      onMouseLeave={(event) => { if (!selected) event.currentTarget.style.background = "none"; }}
    >
      <Hash size={13} strokeWidth={2} style={{ flexShrink: 0, color: channel.unread > 0 ? "var(--accent)" : "var(--text-dim)" }} aria-hidden="true" />
      <span style={{
        flex: 1,
        minWidth: 0,
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        fontSize: 12,
        fontWeight: channel.unread > 0 ? 700 : 500,
        color: channel.unread > 0 ? "var(--text)" : undefined,
      }}>
        {channel.name}
      </span>
      {channel.unread > 0 && (
        <span
          aria-label={unreadLabel}
          style={{
            flexShrink: 0,
            minWidth: 18,
            padding: "1px 5px",
            borderRadius: 9,
            background: "var(--accent-strong)",
            color: "var(--on-accent)",
            fontSize: 10,
            fontWeight: 700,
            textAlign: "center",
          }}
        >
          {channel.unread}
        </span>
      )}
    </button>
  );
}
