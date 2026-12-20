import type { DatabaseSync, SQLInputValue } from 'node:sqlite';

export type RequestStatus = 'processing' | 'needs_info' | 'approved' | 'denied' | 'escalated';

export interface CustomerRow {
  id: string;
  name: string;
  email: string;
  flagged: number;
  scenario: string;
}

export interface ItemRow {
  id: string;
  name: string;
  category: string;
  price_cents: number;
  quantity: number;
  final_sale: number;
  order_id: string;
  customer_id: string;
  order_status: 'processing' | 'shipped' | 'delivered';
  placed_at: string;
  delivered_at: string | null;
}

export interface RequestRow {
  id: string;
  customer_id: string;
  item_id: string;
  status: RequestStatus;
  amount_cents: number;
  reason: string | null;
  rule_id: string | null;
  decision_reason: string | null;
  ai_summary: string | null;
  sentiment: string | null;
  ai_mode: string;
  suspicious: number;
  clarifications: number;
  appealed: number;
  resolved_by: string | null;
  created_at: string;
  updated_at: string;
  customer_name: string;
  item_name: string;
  order_id: string;
}

export interface MessageRow {
  id: number;
  role: 'customer' | 'assistant' | 'agent';
  body: string;
  created_at: string;
}

export interface AuditRow {
  id: number;
  type: string;
  summary: string;
  detail: string;
  created_at: string;
}

type RequestChanges = Partial<
  Pick<RequestRow, 'status' | 'reason' | 'rule_id' | 'decision_reason' | 'ai_summary' | 'sentiment' | 'ai_mode' | 'suspicious' | 'clarifications' | 'appealed' | 'resolved_by'>
>;

const ITEM_QUERY = `
  SELECT i.*, o.customer_id, o.status AS order_status, o.placed_at, o.delivered_at
  FROM order_items i JOIN orders o ON o.id = i.order_id`;
const REQUEST_QUERY = `
  SELECT r.*, c.name AS customer_name, i.name AS item_name, i.order_id
  FROM refund_requests r
  JOIN customers c ON c.id = r.customer_id
  JOIN order_items i ON i.id = r.item_id`;

/** All SQL lives here. Values are always bound as parameters. */
export function createRepository(db: DatabaseSync) {
  const all = <T>(sql: string, ...params: SQLInputValue[]) => db.prepare(sql).all(...params) as unknown as T[];
  const one = <T>(sql: string, ...params: SQLInputValue[]) => db.prepare(sql).get(...params) as unknown as T | undefined;
  const timestamp = () => new Date().toISOString();

  return {
    listCustomers: () => all<CustomerRow>('SELECT * FROM customers ORDER BY id'),
    getCustomer: (id: string) => one<CustomerRow>('SELECT * FROM customers WHERE id = ?', id),
    listItems: (customerId: string) => all<ItemRow>(`${ITEM_QUERY} WHERE o.customer_id = ? ORDER BY o.placed_at DESC, i.id`, customerId),
    getItem: (id: string) => one<ItemRow>(`${ITEM_QUERY} WHERE i.id = ?`, id),

    getRequest: (id: string) => one<RequestRow>(`${REQUEST_QUERY} WHERE r.id = ?`, id),
    listRequests: () => all<RequestRow>(`${REQUEST_QUERY} ORDER BY r.updated_at DESC LIMIT 200`),
    listRequestsByCustomer: (customerId: string) => all<RequestRow>(`${REQUEST_QUERY} WHERE r.customer_id = ? ORDER BY r.created_at DESC`, customerId),
    findActiveRequest: (itemId: string) => one<RequestRow>(`${REQUEST_QUERY} WHERE r.item_id = ? AND r.status <> 'denied'`, itemId),
    wasDenied: (itemId: string) => one(`SELECT 1 FROM refund_requests WHERE item_id = ? AND status = 'denied'`, itemId) !== undefined,
    countByStatus: () => all<{ status: RequestStatus; count: number; cents: number }>('SELECT status, COUNT(*) AS count, SUM(amount_cents) AS cents FROM refund_requests GROUP BY status'),

    approvedOnOrder: (orderId: string) =>
      one<{ cents: number }>(`
        SELECT COALESCE(SUM(r.amount_cents), 0) AS cents FROM refund_requests r
        JOIN order_items i ON i.id = r.item_id WHERE i.order_id = ? AND r.status = 'approved'`, orderId)!.cents,
    countApprovedSince: (customerId: string, since: Date) =>
      one<{ count: number }>(`SELECT COUNT(*) AS count FROM refund_requests WHERE customer_id = ? AND status = 'approved' AND updated_at >= ?`, customerId, since.toISOString())!.count,

    insertRequest(request: { id: string; customerId: string; itemId: string; amountCents: number; aiMode: string }) {
      const now = timestamp();
      db.prepare(`
        INSERT INTO refund_requests (id, customer_id, item_id, status, amount_cents, ai_mode, created_at, updated_at)
        VALUES (?, ?, ?, 'processing', ?, ?, ?, ?)`,
      ).run(request.id, request.customerId, request.itemId, request.amountCents, request.aiMode, now, now);
    },

    /** Updates only if the request is still in the expected status. Returns false if it has moved on. */
    updateRequest(id: string, expected: RequestStatus, changes: RequestChanges): boolean {
      // Column names come from the typed keys above, never from user input.
      const columns = Object.keys(changes) as (keyof RequestChanges)[];
      const result = db
        .prepare(`UPDATE refund_requests SET ${columns.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND status = ?`)
        .run(...columns.map((c) => changes[c] ?? null), timestamp(), id, expected);
      return result.changes === 1;
    },

    listStuckRequests: () => all<RequestRow>(`${REQUEST_QUERY} WHERE r.status = 'processing'`),

    /** Decided, but the server stopped before the customer got an answer. */
    listUnanswered: () =>
      all<RequestRow>(`${REQUEST_QUERY} WHERE r.status <> 'processing'
        AND (SELECT role FROM messages WHERE request_id = r.id ORDER BY id DESC LIMIT 1) = 'customer'`),

    listMessages: (requestId: string) => all<MessageRow>('SELECT * FROM messages WHERE request_id = ? ORDER BY id', requestId),
    addMessage: (requestId: string, role: MessageRow['role'], body: string) =>
      db.prepare('INSERT INTO messages (request_id, role, body, created_at) VALUES (?, ?, ?, ?)').run(requestId, role, body, timestamp()),
    listAudit: (requestId: string) => all<AuditRow>('SELECT * FROM audit_events WHERE request_id = ? ORDER BY id', requestId),
    addAudit: (requestId: string, type: string, summary: string, detail: unknown = {}) =>
      db.prepare('INSERT INTO audit_events (request_id, type, summary, detail, created_at) VALUES (?, ?, ?, ?, ?)').run(requestId, type, summary, JSON.stringify(detail), timestamp()),
  };
}

export type Repository = ReturnType<typeof createRepository>;
