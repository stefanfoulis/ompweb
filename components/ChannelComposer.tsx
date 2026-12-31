"use client";

import { useCallback, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { SendHorizontal } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useIsMobile } from "@/hooks/useIsMobile";
import { isSubmitKey } from "@/lib/composer-prefs";
import { MAX_CHANNEL_MESSAGE_CHARS } from "@/lib/channels/types";
import { mentionToken } from "./Channel-helpers";

/** A member the composer can mention: the session's id and the name it goes by right now. */
export interface MentionTarget {
  sessionId: string;
  name: string;
  detail: string;
}

/**
 * An IME commit arrives as `compositionend` followed by the Enter that committed it. Within this
 * window Enter belongs to the IME, not to sending — the same grace the session composer keeps.
 */
const COMPOSITION_END_ENTER_GRACE_MS = 100;

/** The `@` run under the caret, or null when the caret is not in one. */
function mentionQuery(value: string, caret: number): { start: number; query: string } | null {
  const before = value.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  // A mention starts a word: `foo@bar` is an address, not a mention.
  if (at > 0 && !/[\s(]/.test(before[at - 1])) return null;
  const query = before.slice(at + 1);
  // The token the autocomplete inserts has no spaces, so neither has the query that selects it.
  if (/\s/.test(query)) return null;
  return { start: at, query };
}

/**
 * The channel composer: Markdown in, Enter sends (Shift+Enter adds a line, and on phones Enter
 * adds a line and the Send button submits), `@` completes over the channel's members.
 *
 * The mentions that travel with the message are session ids, not text: each completion records the
 * id it inserted, and a mention whose `@token` the user deleted again before sending is dropped.
 */
export function ChannelComposer({ members, disabled, disabledReason, onSend }: {
  members: readonly MentionTarget[];
  disabled?: boolean;
  /** Shown in place of the input when posting is refused (an archived channel). */
  disabledReason?: string;
  onSend: (body: string, mentions: string[]) => Promise<void>;
}) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const [value, setValue] = useState("");
  const [sending, setSending] = useState(false);
  const [query, setQuery] = useState<{ start: number; query: string } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Session id per inserted token: what turns the text back into addressable ids at send.
  const insertedRef = useRef(new Map<string, string>());
  const composingRef = useRef(false);
  const compositionEndedAtRef = useRef(0);

  const matches = useMemo(() => {
    if (!query) return [];
    const needle = query.query.toLowerCase();
    return members
      .filter((member) => mentionToken(member.name).toLowerCase().includes(needle))
      .slice(0, 8);
  }, [members, query]);
  const menuOpen = query !== null && matches.length > 0;

  const updateQuery = useCallback((text: string, caret: number | null) => {
    const next = caret === null ? null : mentionQuery(text, caret);
    setQuery(next);
    setActiveIndex(0);
  }, []);

  const applyMention = useCallback((member: MentionTarget) => {
    const element = textareaRef.current;
    if (!element || !query) return;
    const token = mentionToken(member.name);
    insertedRef.current.set(token, member.sessionId);
    const caret = element.selectionStart ?? value.length;
    const next = `${value.slice(0, query.start)}@${token} ${value.slice(caret)}`;
    const cursor = query.start + token.length + 2;
    setValue(next);
    setQuery(null);
    requestAnimationFrame(() => {
      element.focus();
      element.setSelectionRange(cursor, cursor);
    });
  }, [query, value]);

  const send = useCallback(() => {
    const body = value.trim();
    if (!body || sending || disabled) return;
    // Only the mentions still written in the message, and still members, travel with it.
    const mentions: string[] = [];
    for (const [token, sessionId] of insertedRef.current) {
      if (!body.includes(`@${token}`)) continue;
      if (!members.some((member) => member.sessionId === sessionId)) continue;
      if (!mentions.includes(sessionId)) mentions.push(sessionId);
    }
    setSending(true);
    onSend(body, mentions)
      .then(() => {
        setValue("");
        setQuery(null);
        insertedRef.current.clear();
      })
      .catch(() => {
        // The caller reports the failure; the text stays so it can be sent again.
      })
      .finally(() => setSending(false));
  }, [value, sending, disabled, members, onSend]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const native = event.nativeEvent;
    const recentlyComposed = Date.now() - compositionEndedAtRef.current < COMPOSITION_END_ENTER_GRACE_MS;
    const isComposing = composingRef.current || native.isComposing || native.keyCode === 229;

    if (event.key === "Enter" && !event.shiftKey && (isComposing || recentlyComposed)) {
      if (recentlyComposed) event.preventDefault();
      return;
    }
    if (menuOpen && !isComposing) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((index) => Math.min(matches.length - 1, index + 1));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((index) => Math.max(0, index - 1));
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setQuery(null);
        return;
      }
      // Ctrl/Cmd+Enter sends the text as typed, as in the session composer.
      if ((event.key === "Tab" || (event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.metaKey)) && matches[activeIndex]) {
        event.preventDefault();
        applyMention(matches[activeIndex]);
        return;
      }
    }
    if (isSubmitKey(event, isMobile)) {
      event.preventDefault();
      send();
    }
  };

  if (disabled && disabledReason) {
    return (
      <div style={{ padding: "12px 16px", borderTop: "1px solid var(--border)", color: "var(--text-muted)", fontSize: 12 }}>
        {disabledReason}
      </div>
    );
  }

  return (
    <div style={{ position: "relative", flexShrink: 0, borderTop: "1px solid var(--border)", padding: "8px 12px", background: "var(--bg-panel)" }}>
      {menuOpen && (
        <ul
          id="channel-mention-menu"
          role="listbox"
          aria-label={t("channels.mentionMenu")}
          className="dropdown-surface"
          style={{
            position: "absolute",
            bottom: "calc(100% - 4px)",
            left: 12,
            right: 12,
            maxHeight: 220,
            margin: 0,
            padding: 4,
            overflowY: "auto",
            listStyle: "none",
            background: "var(--bg-panel)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius-card)",
            boxShadow: "var(--shadow-pop)",
            zIndex: 50,
          }}
        >
          {matches.map((member, index) => (
            <li key={member.sessionId}>
              <button
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                onMouseDown={(event) => { event.preventDefault(); applyMention(member); }}
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  gap: 8,
                  width: "100%",
                  padding: "6px 8px",
                  border: "none",
                  borderRadius: 6,
                  background: index === activeIndex ? "var(--bg-selected)" : "transparent",
                  color: "var(--text)",
                  cursor: "pointer",
                  textAlign: "left",
                  fontSize: 12,
                }}
              >
                <span style={{ fontWeight: 600 }}>@{mentionToken(member.name)}</span>
                <span style={{ color: "var(--text-dim)", fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {member.detail}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div style={{ display: "flex", alignItems: "flex-end", gap: 8 }}>
        <textarea
          ref={textareaRef}
          value={value}
          disabled={disabled || sending}
          rows={2}
          maxLength={MAX_CHANNEL_MESSAGE_CHARS}
          placeholder={t("channels.composerPlaceholder")}
          aria-label={t("channels.composerLabel")}
          role={menuOpen ? "combobox" : undefined}
          aria-expanded={menuOpen ? true : undefined}
          aria-controls={menuOpen ? "channel-mention-menu" : undefined}
          aria-autocomplete="list"
          onChange={(event) => {
            setValue(event.target.value);
            if (!composingRef.current) updateQuery(event.target.value, event.target.selectionStart);
          }}
          onSelect={(event) => {
            if (!composingRef.current) updateQuery(event.currentTarget.value, event.currentTarget.selectionStart);
          }}
          onKeyDown={onKeyDown}
          onCompositionStart={() => { composingRef.current = true; }}
          onCompositionEnd={(event) => {
            composingRef.current = false;
            compositionEndedAtRef.current = Date.now();
            updateQuery(event.currentTarget.value, event.currentTarget.selectionStart);
          }}
          onBlur={() => setQuery(null)}
          style={{
            flex: 1,
            minHeight: 44,
            maxHeight: 200,
            padding: "8px 10px",
            resize: "vertical",
            background: "var(--bg)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius-control)",
            outline: "none",
            color: "var(--text)",
            font: "inherit",
            fontSize: 13,
            lineHeight: 1.5,
          }}
        />
        <button
          type="button"
          onClick={send}
          disabled={disabled || sending || value.trim().length === 0}
          aria-label={t("channels.send")}
          title={t("channels.send")}
          className="ui-focus-ring"
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: 38,
            height: 38,
            flexShrink: 0,
            border: "none",
            borderRadius: "var(--radius-control)",
            background: value.trim().length > 0 && !sending ? "var(--accent-strong)" : "var(--bg-hover)",
            color: value.trim().length > 0 && !sending ? "var(--on-accent)" : "var(--text-dim)",
            cursor: value.trim().length > 0 && !sending ? "pointer" : "not-allowed",
          }}
        >
          <SendHorizontal size={16} strokeWidth={1.9} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
