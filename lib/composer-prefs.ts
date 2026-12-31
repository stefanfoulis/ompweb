/**
 * Client-side composer preferences (localStorage). These live outside the
 * native OMP config because they are ompweb UI behaviors.
 */

export type SubmitDuringRunBehavior = "steer" | "queue";

const SUBMIT_DURING_RUN_KEY = "omp-web:submit-during-run";

/** The default, applied when nothing was ever stored under the key. */
export const DEFAULT_SUBMIT_DURING_RUN_BEHAVIOR: SubmitDuringRunBehavior = "queue";

/**
 * How a composer submit during a run is delivered. Defaults to `queue`:
 * queuing stays resilient while a `!!` shell command owns the session, where a
 * live steer/prompt frame would collide with the running bash command instead
 * of joining the next turn.
 *
 * Only an explicitly stored choice overrides that default — the option was
 * never written unless the user picked one, so an absent key simply yields
 * "queue" and no stored value needs rewriting.
 */
export function getSubmitDuringRunBehavior(): SubmitDuringRunBehavior {
  if (typeof window === "undefined") return DEFAULT_SUBMIT_DURING_RUN_BEHAVIOR;
  try {
    const value = window.localStorage.getItem(SUBMIT_DURING_RUN_KEY);
    if (value === "steer" || value === "queue") return value;
  } catch {
    // storage unavailable — fall through to the default
  }
  return DEFAULT_SUBMIT_DURING_RUN_BEHAVIOR;
}

export function setSubmitDuringRunBehavior(behavior: SubmitDuringRunBehavior): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SUBMIT_DURING_RUN_KEY, behavior);
  } catch {
    // storage unavailable — the preference simply won't persist
  }
}

const ENTER_ADDS_LINE_KEY = "omp-web:enter-adds-line";
const enterAddsLineListeners = new Set<() => void>();

/**
 * Whether a bare Enter in a composer adds a line, leaving Ctrl/Cmd+Enter to
 * send. On by default, so a half-written message is not sent by accident.
 */
export function getEnterAddsLine(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(ENTER_ADDS_LINE_KEY) !== "false";
  } catch {
    // storage unavailable — fall through to the default
  }
  return true;
}

export function setEnterAddsLine(on: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ENTER_ADDS_LINE_KEY, String(on));
  } catch {
    // storage unavailable — the preference simply won't persist
  }
  for (const listener of enterAddsLineListeners) listener();
}

/** For `useSyncExternalStore`: a mounted composer shows the shortcut in tooltips. */
export function subscribeEnterAddsLine(onChange: () => void): () => void {
  enterAddsLineListeners.add(onChange);
  return () => {
    enterAddsLineListeners.delete(onChange);
  };
}

/**
 * Whether a keydown in a composer submits it. Ctrl/Cmd+Enter always does,
 * also on the mobile breakpoint, where a hardware keyboard may be attached.
 * A bare Enter does only with the preference off, and never on mobile: soft
 * keyboards rarely offer Shift+Enter. The caller handles IME composition and
 * leaves any other key to the browser, which inserts the newline itself.
 */
export function isSubmitKey(
  event: { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
  isMobile: boolean,
  enterAddsLine: boolean = getEnterAddsLine(),
): boolean {
  if (event.key !== "Enter" || event.shiftKey) return false;
  if (event.ctrlKey || event.metaKey) return true;
  return !isMobile && !enterAddsLine;
}

/** Ghost-text word completion: `auto` enables it only with a physical keyboard. */
export type WordCompletionMode = "auto" | "on" | "off";

const WORD_COMPLETION_KEY = "omp-web:word-completion";

export function getWordCompletionMode(): WordCompletionMode {
  if (typeof window === "undefined") return "auto";
  try {
    const value = window.localStorage.getItem(WORD_COMPLETION_KEY);
    if (value === "auto" || value === "on" || value === "off") return value;
  } catch {
    // storage unavailable — fall through to the default
  }
  return "auto";
}

export function setWordCompletionMode(mode: WordCompletionMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WORD_COMPLETION_KEY, mode);
  } catch {
    // storage unavailable — the preference simply won't persist
  }
}

/**
 * Whether ghost text is on. Browsers cannot see an on-screen keyboard, so
 * `auto` goes by the primary pointer: a mouse/trackpad (`pointer: fine`)
 * means a physical keyboard is likely; touch devices bring their own
 * keyboard suggestions and have no Tab key.
 */
export function isWordCompletionEnabled(mode: WordCompletionMode = getWordCompletionMode()): boolean {
  if (mode !== "auto") return mode === "on";
  return typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches;
}

const ASK_DIALOG_HEIGHT_KEY = "omp-web:ask-dialog-height";

/** The user's last chosen height for the composer-attached ask panel, so the
 * next question opens at the same size. Undefined means no override: the
 * panel falls back to its default cap. */
export function getAskDialogHeight(): number | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const value = window.localStorage.getItem(ASK_DIALOG_HEIGHT_KEY);
    const parsed = value === null ? NaN : Number(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  } catch {
    // storage unavailable — fall through to the default
  }
  return undefined;
}

export function setAskDialogHeight(px: number | undefined): void {
  if (typeof window === "undefined") return;
  try {
    if (px === undefined) window.localStorage.removeItem(ASK_DIALOG_HEIGHT_KEY);
    else window.localStorage.setItem(ASK_DIALOG_HEIGHT_KEY, String(px));
  } catch {
    // storage unavailable — the preference simply won't persist
  }
}

const ASK_DIALOG_EXPANDED_KEY = "omp-web:ask-dialog-expanded";

/** Whether the last ask panel was left as a near-fullscreen overlay. */
export function getAskDialogExpanded(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(ASK_DIALOG_EXPANDED_KEY) === "1";
  } catch {
    // storage unavailable — fall through to the default
  }
  return false;
}

export function setAskDialogExpanded(on: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ASK_DIALOG_EXPANDED_KEY, on ? "1" : "0");
  } catch {
    // storage unavailable — the preference simply won't persist
  }
}
