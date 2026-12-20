import { useEffect, useRef, useState } from 'react';
import type { Message, Status } from './api';

export const formatUsd = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
export const formatDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export const formatTime = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong.');

const STATUS_LABEL: Record<Status, string> = {
  processing: 'Processing',
  needs_info: 'Needs info',
  approved: 'Approved',
  denied: 'Denied',
  escalated: 'Escalated',
};

export const StatusBadge = ({ status }: { status: Status }) => <span className={`badge ${status}`}>{STATUS_LABEL[status]}</span>;

const SENDER: Record<Message['role'], string> = { customer: 'Customer', assistant: 'Refund assistant', agent: 'Support specialist' };

export function Conversation({ messages, customerLabel = 'Customer' }: { messages: Pick<Message, 'id' | 'role' | 'body'>[]; customerLabel?: string }) {
  return messages.map((m) => (
    <div key={m.id} className={`bubble ${m.role}`}>
      <span className="sender">{m.role === 'customer' ? customerLabel : SENDER[m.role]}</span>
      <p>{m.body}</p>
    </div>
  ));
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

/** Runs the callback now and every few seconds while the tab is visible. */
export function usePolling(callback: () => void, key: string, intervalMs = 4000) {
  const latest = useRef(callback);
  latest.current = callback;
  useEffect(() => {
    latest.current();
    const timer = setInterval(() => document.visibilityState === 'visible' && latest.current(), intervalMs);
    return () => clearInterval(timer);
  }, [key, intervalMs]);
}
