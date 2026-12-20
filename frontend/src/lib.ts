import { useEffect, useRef, useState } from 'react';

export const formatUsd = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
export const formatDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export const formatTime = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong.');

export function timeAgo(iso: string): string {
  const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  return formatDate(iso);
}

/** State that survives a page reload but not closing the tab. */
export function useSessionState<T>(key: string): [T | null, (value: T | null) => void] {
  const [value, setValue] = useState<T | null>(() => JSON.parse(sessionStorage.getItem(key) ?? 'null'));
  return [
    value,
    (next) => {
      if (next === null) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(next));
      setValue(next);
    },
  ];
}

/** Runs the callback now and then repeatedly while the tab is visible. A null interval turns it off. */
export function usePolling(callback: () => void, key: string, intervalMs: number | null) {
  const latest = useRef(callback);
  latest.current = callback;
  useEffect(() => {
    if (intervalMs === null) return;
    latest.current();
    const timer = setInterval(() => document.visibilityState === 'visible' && latest.current(), intervalMs);
    return () => clearInterval(timer);
  }, [key, intervalMs]);
}

/** Wraps a loader so that a slow, older response can never overwrite a newer one. */
export function useLatest() {
  const counter = useRef(0);
  return async function load<T>(request: Promise<T>, apply: (value: T) => void) {
    const ticket = ++counter.current;
    const value = await request;
    if (ticket === counter.current) apply(value);
  };
}
