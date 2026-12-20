import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { ApiError } from '../errors.ts';

type Session = { role: 'admin' } | { role: 'customer'; customerId: string };

const LIFETIME_MS = 8 * 60 * 60 * 1000;
const sha256 = (text: string) => createHash('sha256').update(text).digest();

/** Hashing first gives equal lengths, which timingSafeEqual requires. */
export const safeEqual = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));

/** Minimal signed tokens: base64url(payload).hmac */
export function createAuth(secret: string) {
  const sign = (payload: string) => createHmac('sha256', secret).update(payload).digest('base64url');

  function verify(req: Request): Session {
    const token = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
    const [payload, signature] = token.split('.');
    if (payload && signature && safeEqual(signature, sign(payload))) {
      const session = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Session & { expiresAt: number };
      if (session.expiresAt > Date.now()) return session;
    }
    throw new ApiError(401, 'unauthorized', 'Please sign in again.');
  }

  return {
    issue(session: Session): string {
      const payload = Buffer.from(JSON.stringify({ ...session, expiresAt: Date.now() + LIFETIME_MS })).toString('base64url');
      return `${payload}.${sign(payload)}`;
    },
    requireAdmin: ((req, _res, next) => {
      if (verify(req).role !== 'admin') throw new ApiError(403, 'forbidden', 'Support access only.');
      next();
    }) satisfies RequestHandler as RequestHandler,
    requireCustomer: ((req, res, next) => {
      const session = verify(req);
      if (session.role !== 'customer') throw new ApiError(403, 'forbidden', 'Customer access only.');
      res.locals.customerId = session.customerId;
      next();
    }) satisfies RequestHandler as RequestHandler,
  };
}
