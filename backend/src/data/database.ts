import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { seed } from './seed.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  flagged INTEGER NOT NULL DEFAULT 0,
  scenario TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  status TEXT NOT NULL CHECK (status IN ('processing', 'shipped', 'delivered')),
  placed_at TEXT NOT NULL,
  delivered_at TEXT
);
CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  quantity INTEGER NOT NULL,
  final_sale INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS refund_requests (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  item_id TEXT NOT NULL REFERENCES order_items(id),
  status TEXT NOT NULL CHECK (status IN ('processing', 'needs_info', 'approved', 'denied', 'escalated')),
  amount_cents INTEGER NOT NULL,
  reason TEXT,
  rule_id TEXT,
  decision_reason TEXT,
  ai_summary TEXT,
  sentiment TEXT,
  ai_mode TEXT NOT NULL,
  suspicious INTEGER NOT NULL DEFAULT 0,
  clarifications INTEGER NOT NULL DEFAULT 0,
  appealed INTEGER NOT NULL DEFAULT 0,
  resolved_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- The database itself guarantees an item cannot be refunded twice or have two open requests.
CREATE UNIQUE INDEX IF NOT EXISTS one_active_request_per_item
  ON refund_requests(item_id) WHERE status <> 'denied';
CREATE INDEX IF NOT EXISTS requests_by_customer ON refund_requests(customer_id);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL REFERENCES refund_requests(id),
  role TEXT NOT NULL CHECK (role IN ('customer', 'assistant', 'agent')),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_by_request ON messages(request_id);
CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL REFERENCES refund_requests(id),
  type TEXT NOT NULL,
  summary TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_by_request ON audit_events(request_id);
`;

export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM customers').get() as { count: number };
  if (count === 0) transaction(db, () => seed(db));
  return db;
}

export function resetDatabase(db: DatabaseSync): void {
  transaction(db, () => {
    for (const table of ['audit_events', 'messages', 'refund_requests', 'order_items', 'orders', 'customers']) {
      db.exec(`DELETE FROM ${table}`);
    }
    seed(db);
  });
}

/** node:sqlite is synchronous, so nothing else can run between BEGIN and COMMIT. */
export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
