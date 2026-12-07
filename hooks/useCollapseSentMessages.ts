"use client";

import { useSyncExternalStore } from "react";

// Whether a sent text-only message starts as a one-line preview. Off by
// default: the bubble then shows the message up to its 300px cap and scrolls
// inside past that. Per browser, like the other Interface & Behavior toggles.
const STORAGE_KEY = "omp-web:collapse-sent-messages";

const listeners = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

function storedValue(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function serverValue(): boolean {
  return false;
}

function setCollapseSentMessages(collapse: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(collapse));
  } catch {
    // ignore storage quota / privacy-mode errors
  }
  for (const listener of listeners) listener();
}

export function useCollapseSentMessages(): [boolean, (collapse: boolean) => void] {
  const collapse = useSyncExternalStore(subscribe, storedValue, serverValue);
  return [collapse, setCollapseSentMessages];
}
