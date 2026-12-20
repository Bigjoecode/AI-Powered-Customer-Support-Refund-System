import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import express, { type ErrorRequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { z } from 'zod';
import type { AiProvider } from '../ai/types.ts';
import type { Config } from '../config.ts';
import { resetDatabase } from '../data/database.ts';
import type { RequestRow } from '../data/repository.ts';
import { ApiError } from '../errors.ts';
import { refundDaysLeft } from '../policy/engine.ts';
import { createRefundService } from '../services/refunds.ts';
import { createAuth, safeEqual } from './auth.ts';

const MessageText = z.string().trim().min(1, 'Please write a message.').max(2000, 'Please keep your message under 2000 characters.');
const SubmitBody = z.object({ itemId: z.string().max(50), message: MessageText });
const AnswerBody = z.object({ message: MessageText });
const ResolveBody = z.object({
  decision: z.enum(['approved', 'denied']),
  note: z.string().trim().min(1, 'Please add a note for the customer.').max(1000),
});

const policyDocument = readFileSync(new URL('../../policy/refund-policy.md', import.meta.url), 'utf8');

export function createApp(db: DatabaseSync, ai: AiProvider, config: Pick<Config, 'adminPassword' | 'sessionSecret'>) {
  const service = createRefundService(db, ai);
  const { repo } = service;
  const auth = createAuth(config.sessionSecret);
  const app = express();

  const limit = (max: number) =>
    rateLimit({
      windowMs: 60_000,
      limit: max,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: () => {
        throw new ApiError(429, 'rate_limited', 'Too many requests. Please wait a minute and try again.');
      },
    });
  const aiLimit = limit(20);

  app.set('trust proxy', 1); // Exactly one proxy (nginx) sits in front.
  app.use(helmet());
  app.use(express.json({ limit: '16kb' }));

  /**
   * Where a request is while the customer waits. The decision is saved before the reply is
   * written, so the UI uses this to reveal both together.
   */
  const stageOf = (status: RequestRow['status'], lastRole?: string) =>
    status === 'processing' ? 'reading' : lastRole === 'customer' ? 'replying' : null;

  /** What a customer may see. Leaves out rule codes, risk signals and AI notes. */
  const customerView = (r: RequestRow) => {
    const messages = repo.listMessages(r.id);
    return {
      id: r.id,
      orderId: r.order_id,
      itemId: r.item_id,
      itemName: r.item_name,
      status: r.status,
      stage: stageOf(r.status, messages.at(-1)?.role),
      amountCents: r.amount_cents,
      canAppeal: r.status === 'denied' && !r.appealed && !r.resolved_by && !repo.findActiveRequest(r.item_id),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      messages: messages.map((m) => ({ id: m.id, role: m.role, body: m.body, createdAt: m.created_at })),
    };
  };

  const adminView = (r: RequestRow) => ({
    id: r.id,
    customerName: r.customer_name,
    orderId: r.order_id,
    itemName: r.item_name,
    status: r.status,
    amountCents: r.amount_cents,
    reason: r.reason,
    ruleId: r.rule_id,
    decisionReason: r.decision_reason,
    aiSummary: r.ai_summary,
    sentiment: r.sentiment,
    aiMode: r.ai_mode,
    suspicious: r.suspicious === 1,
    appealed: r.appealed === 1,
    resolvedBy: r.resolved_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  });

  // --- Public ---
  app.get('/api/health', (_req, res) => void res.json({ status: 'ok', aiMode: ai.mode }));

  // Demo sign-in: pick a sample customer. A real store would use its own customer login here.
  app.get('/api/demo/customers', (_req, res) => {
    res.json(repo.listCustomers().map(({ id, name, scenario }) => ({ id, name, scenario })));
  });
  app.post('/api/demo/sign-in', (req, res) => {
    const { customerId } = z.object({ customerId: z.string() }).parse(req.body);
    const customer = repo.getCustomer(customerId);
    if (!customer) throw new ApiError(404, 'not_found', 'Customer not found.');
    res.json({ token: auth.issue({ role: 'customer', customerId }), name: customer.name });
  });

  // --- Customer ---
  app.use('/api/customer', auth.requireCustomer);
  app.get('/api/customer/items', (_req, res) => {
    res.json(
      repo.listItems(res.locals.customerId).map((i) => ({
        id: i.id,
        orderId: i.order_id,
        name: i.name,
        amountCents: i.price_cents * i.quantity,
        quantity: i.quantity,
        finalSale: i.final_sale === 1,
        orderStatus: i.order_status,
        placedAt: i.placed_at,
        deliveredAt: i.delivered_at,
        refundDaysLeft: i.delivered_at ? refundDaysLeft(new Date(i.delivered_at)) : null,
      })),
    );
  });
  app.get('/api/customer/refunds', (_req, res) => {
    res.json(repo.listRequestsByCustomer(res.locals.customerId).map(customerView));
  });
  app.post('/api/customer/refunds', aiLimit, async (req, res) => {
    const { itemId, message } = SubmitBody.parse(req.body);
    res.status(201).json(customerView(await service.submit(res.locals.customerId, itemId, message)));
  });
  app.post('/api/customer/refunds/:id/messages', aiLimit, async (req, res) => {
    const { message } = AnswerBody.parse(req.body);
    res.json(customerView(await service.answer(res.locals.customerId, String(req.params.id), message)));
  });
  app.post('/api/customer/refunds/:id/appeal', (req, res) => {
    res.json(customerView(service.appeal(res.locals.customerId, String(req.params.id))));
  });

  // --- Support ---
  app.post('/api/admin/sign-in', limit(10), (req, res) => {
    const { password } = z.object({ password: z.string().max(200) }).parse(req.body);
    if (!safeEqual(password, config.adminPassword)) throw new ApiError(401, 'wrong_password', 'Incorrect password.');
    res.json({ token: auth.issue({ role: 'admin' }) });
  });
  app.use('/api/admin', auth.requireAdmin);
  // Staff only: the full policy names the risk thresholds.
  app.get('/api/admin/policy', (_req, res) => void res.json({ markdown: policyDocument }));
  app.get('/api/admin/refunds', (_req, res) => {
    const totals = { processing: 0, needs_info: 0, approved: 0, denied: 0, escalated: 0 };
    let approvedCents = 0;
    for (const row of repo.countByStatus()) {
      totals[row.status] = row.count;
      if (row.status === 'approved') approvedCents = row.cents;
    }
    res.json({ totals, approvedCents, requests: repo.listRequests().map(adminView) });
  });
  app.get('/api/admin/refunds/:id', (req, res) => {
    const request = repo.getRequest(String(req.params.id));
    if (!request) throw new ApiError(404, 'not_found', 'Refund request not found.');
    res.json({
      ...adminView(request),
      messages: customerView(request).messages,
      audit: repo.listAudit(request.id).map((e) => ({ id: e.id, type: e.type, summary: e.summary, detail: JSON.parse(e.detail), createdAt: e.created_at })),
    });
  });
  app.post('/api/admin/refunds/:id/resolve', (req, res) => {
    const { decision, note } = ResolveBody.parse(req.body);
    res.json(adminView(service.resolve(String(req.params.id), decision, note)));
  });
  app.post('/api/admin/reset', (_req, res) => {
    resetDatabase(db);
    res.json({ status: 'reset' });
  });

  app.use((_req, _res, next) => next(new ApiError(404, 'not_found', 'Not found.')));

  app.use(((error, _req, res, _next) => {
    if (error instanceof ApiError) {
      res.status(error.status).json({ error: { code: error.code, message: error.message } });
    } else if (error instanceof z.ZodError) {
      res.status(400).json({ error: { code: 'invalid_input', message: error.issues[0]?.message ?? 'Invalid input.' } });
    } else if (error?.status >= 400 && error?.status < 500) {
      // Raised by express.json for malformed or oversized bodies.
      res.status(error.status).json({ error: { code: 'invalid_body', message: 'The request body is invalid.' } });
    } else {
      console.error('[http] unexpected error', error);
      res.status(500).json({ error: { code: 'internal', message: 'Something went wrong. Please try again.' } });
    }
  }) satisfies ErrorRequestHandler);

  return { app, service };
}
