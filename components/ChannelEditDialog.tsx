"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { MAX_CHANNEL_TOPIC_CHARS, normalizeChannelName, type ChannelDetail, type ChannelSummary } from "@/lib/channels/types";
import { ChannelRequestError, createChannel, patchChannel } from "@/hooks/useChannels";
import { Dialog, DialogContent, DialogTitle } from "./ui/primitives";
import { Field, TextInput } from "./ui/field";

type Mode = "create" | "rename" | "topic";

/**
 * Creates a channel, renames one, or edits its topic. The dialog makes the request itself and
 * shows the server's answer (an invalid or taken name is only decided there), so every caller
 * reports the same failures.
 */
export function ChannelEditDialog({ open, mode, channel, onOpenChange, onSaved }: {
  open: boolean;
  mode: Mode;
  /** The channel being edited; ignored by `create`. */
  channel?: ChannelSummary | null;
  onOpenChange: (open: boolean) => void;
  onSaved?: (channel: ChannelDetail) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Each opening starts from what the channel holds now, not from the last attempt's text.
  useEffect(() => {
    if (!open) return;
    setName(mode === "create" ? "" : channel?.name ?? "");
    setTopic(mode === "rename" ? "" : channel?.topic ?? "");
    setError(null);
    setBusy(false);
  }, [open, mode, channel?.name, channel?.topic]);

  const nameShown = mode !== "topic";
  const topicShown = mode !== "rename";
  const nameValid = !nameShown || normalizeChannelName(name) !== null;

  // Editing needs the channel the header is still loading.
  const ready = mode === "create" || Boolean(channel);

  const submit = () => {
    if (busy || !nameValid || !ready) return;
    setBusy(true);
    setError(null);
    const request = mode === "create" || !channel
      ? createChannel(name, topic)
      : patchChannel(channel.id, mode === "rename" ? { name } : { topic });
    request
      .then((saved) => {
        onSaved?.(saved);
        onOpenChange(false);
      })
      .catch((failure: unknown) => {
        setError(failure instanceof ChannelRequestError || failure instanceof Error
          ? failure.message
          : String(failure));
      })
      .finally(() => setBusy(false));
  };

  const title = mode === "create"
    ? t("channels.newChannel")
    : mode === "rename" ? t("channels.renameChannel") : t("channels.editTopic");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent ariaLabel={title} style={{ width: 460, maxWidth: "min(92vw, 460px)" }}>
        <DialogTitle>{title}</DialogTitle>
        <form
          onSubmit={(event) => { event.preventDefault(); submit(); }}
          style={{ display: "flex", flexDirection: "column", gap: 12 }}
        >
          {nameShown && (
            <Field label={t("channels.nameLabel")} hint={t("channels.nameHint")}>
              <TextInput
                value={name}
                onChange={setName}
                placeholder={t("channels.namePlaceholder")}
                mono
                invalid={name.length > 0 && !nameValid}
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
          )}
          {topicShown && (
            <Field label={t("channels.topicLabel")} hint={t("channels.topicHint", { max: MAX_CHANNEL_TOPIC_CHARS })}>
              <TextInput
                value={topic}
                onChange={(value) => setTopic(value.slice(0, MAX_CHANNEL_TOPIC_CHARS))}
                placeholder={t("channels.topicPlaceholder")}
              />
            </Field>
          )}
          {error && (
            <div role="alert" style={{ color: "var(--status-error)", fontSize: 12, lineHeight: 1.5 }}>{error}</div>
          )}
          <div className="dialog-actions" style={{ display: "flex", justifyContent: "flex-end", gap: 8, paddingTop: 4 }}>
            <button
              type="button"
              className="dialog-action"
              onClick={() => onOpenChange(false)}
              style={{ padding: "6px 14px", background: "none", border: "1px solid var(--border)", borderRadius: "var(--radius-control)", color: "var(--text-muted)", cursor: "pointer", fontSize: 13 }}
            >
              {t("channels.cancel")}
            </button>
            <button
              type="submit"
              className="dialog-action"
              disabled={busy || !nameValid || !ready}
              style={{ padding: "6px 14px", background: "var(--accent-strong)", border: "none", borderRadius: "var(--radius-control)", color: "var(--on-accent)", cursor: busy || !nameValid || !ready ? "not-allowed" : "pointer", fontSize: 13, fontWeight: 600, opacity: busy || !nameValid || !ready ? 0.6 : 1 }}
            >
              {mode === "create" ? t("channels.create") : t("channels.save")}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
