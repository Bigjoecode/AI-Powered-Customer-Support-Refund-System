export type Status = 'processing' | 'needs_info' | 'approved' | 'denied' | 'escalated';

export type AiMode = 'openai' | 'claude' | 'offline';

export interface Message {
  id: number;
  role: 'customer' | 'assistant' | 'agent';
  body: string;
  createdAt: string;
}

export interface DemoCustomer {
  id: string;
  name: string;
  scenario: string;
}

export interface Item {
  id: string;
  orderId: string;
  name: string;
  amountCents: number;
  quantity: number;
  finalSale: boolean;
  orderStatus: 'processing' | 'shipped' | 'delivered';
  deliveredAt: string | null;
  /** Negative once the window has closed, null before delivery. */
  refundDaysLeft: number | null;
}

export interface CustomerRefund {
  id: string;
  itemId: string;
  status: Status;
  /** What the server is doing right now, or null when it is the customer's or support's turn. */
  stage: 'reading' | 'replying' | null;
  canAppeal: boolean;
  messages: Message[];
}

/** The decision is saved before the reply is written. Hide it until both can be shown together. */
export const shownStatus = (refund: CustomerRefund): Status => (refund.stage ? 'processing' : refund.status);

export interface AdminRefund {
  id: string;
  customerName: string;
  orderId: string;
  itemName: string;
  status: Status;
  amountCents: number;
  reason: string | null;
  ruleId: string | null;
  decisionReason: string | null;
  aiSummary: string | null;
  sentiment: string | null;
  aiMode: AiMode | 'seed';
  suspicious: boolean;
  appealed: boolean;
  resolvedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuditEvent {
  id: number;
  type: string;
  summary: string;
  detail: {
    rules?: { ruleId: string; title: string; triggered: boolean; detail: string }[];
    model?: string;
    latencyMs?: number;
    inputTokens?: number;
    outputTokens?: number;
    rejectedReply?: string;
    reason?: string;
    itemCondition?: string;
    confidence?: string;
    sentiment?: string;
    contradictions?: string[];
    manipulationAttempt?: boolean;
    note?: string;
  };
  createdAt: string;
}

export interface AdminRefundDetail extends AdminRefund {
  messages: Message[];
  audit: AuditEvent[];
}

export interface Overview {
  totals: Record<Status, number>;
  approvedCents: number;
  requests: AdminRefund[];
}

export class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, token?: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new RequestError(0, 'Cannot reach the server. Check your connection and try again.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new RequestError(response.status, data?.error?.message ?? 'The server is not responding. Please try again.');
  }
  return data as T;
}

export const api = {
  health: () => call<{ aiMode: AiMode }>('GET', '/health'),
  customers: () => call<DemoCustomer[]>('GET', '/demo/customers'),
  signInCustomer: (customerId: string) => call<{ token: string; name: string }>('POST', '/demo/sign-in', undefined, { customerId }),
  items: (token: string) => call<Item[]>('GET', '/customer/items', token),
  refunds: (token: string) => call<CustomerRefund[]>('GET', '/customer/refunds', token),
  submit: (token: string, itemId: string, message: string) => call<CustomerRefund>('POST', '/customer/refunds', token, { itemId, message }),
  answer: (token: string, id: string, message: string) => call<CustomerRefund>('POST', `/customer/refunds/${id}/messages`, token, { message }),
  appeal: (token: string, id: string) => call<CustomerRefund>('POST', `/customer/refunds/${id}/appeal`, token),
  signInAdmin: (password: string) => call<{ token: string }>('POST', '/admin/sign-in', undefined, { password }),
  overview: (token: string) => call<Overview>('GET', '/admin/refunds', token),
  detail: (token: string, id: string) => call<AdminRefundDetail>('GET', `/admin/refunds/${id}`, token),
  resolve: (token: string, id: string, decision: 'approved' | 'denied', note: string) =>
    call<AdminRefund>('POST', `/admin/refunds/${id}/resolve`, token, { decision, note }),
  policy: (token: string) => call<{ markdown: string }>('GET', '/admin/policy', token),
  reset: (token: string) => call<unknown>('POST', '/admin/reset', token),
};
