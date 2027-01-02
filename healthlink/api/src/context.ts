import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from './config.ts';
import type { Db, Role } from './db.ts';
import { hashToken, newToken } from './security.ts';

export class HttpError extends Error {
  status: number;
  code: string;
  fields?: Record<string, string>;
  constructor(status: number, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}
export const notFound = (what: string) => new HttpError(404, 'not_found', `${what} not found.`);

export interface SessionUser {
  id: number; email: string; name: string; role: Role; doctorId: number | null;
  /** Someone else chose this password, so nothing works until it is replaced. */
  mustChange: boolean;
}
declare module 'fastify' {
  interface FastifyRequest { user: SessionUser | null; csrf: string | null }
}

const IDLE = 30 * 60_000;
const ABSOLUTE = 8 * 3_600_000;
export const COOKIE = 'hl_session';

export interface Ctx { db: Db; config: Config }

export function createSession({ db, config }: Ctx, reply: FastifyReply, userId: number): string {
  const token = newToken(), csrf = newToken(), now = Date.now();
  db.prepare('DELETE FROM sessions WHERE last_seen < ? OR created_at < ?').run(now - IDLE, now - ABSOLUTE);
  db.prepare('INSERT INTO sessions VALUES (?,?,?,?,?)').run(hashToken(token), userId, csrf, now, now);
  reply.setCookie(COOKIE, token, {
    httpOnly: true, sameSite: 'strict', secure: config.production, path: '/', maxAge: ABSOLUTE / 1000,
  });
  return csrf;
}

export function endSession({ db }: Ctx, req: FastifyRequest, reply: FastifyReply) {
  const token = req.cookies[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  reply.clearCookie(COOKIE, { path: '/' });
}

/** Role and active flag are read on every request, so revoking access is immediate. */
export function loadSession({ db }: Ctx, req: FastifyRequest) {
  const token = req.cookies[COOKIE];
  if (!token) return;
  const now = Date.now(), hash = hashToken(token);
  const row = db.prepare(`SELECT s.csrf, s.last_seen AS lastSeen, u.id, u.email, u.name, u.role, u.doctor_id AS doctorId, u.must_change AS mustChange
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.last_seen > ? AND s.created_at > ? AND u.active = 1`)
    .get(hash, now - IDLE, now - ABSOLUTE) as (SessionUser & { csrf: string; lastSeen: number }) | undefined;
  if (!row) return;
  if (now - row.lastSeen > 60_000)
    db.prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ?').run(now, hash);
  const { csrf, lastSeen: _, ...user } = row;
  req.user = { ...user, mustChange: !!user.mustChange };
  req.csrf = csrf;
}

/** For signing out and changing a password. Everything else uses requireRole. */
export const signedIn = async (req: FastifyRequest) => {
  if (!req.user) throw new HttpError(401, 'unauthenticated', 'Please sign in.');
};
export const requireRole = (...roles: Role[]) => async (req: FastifyRequest) => {
  await signedIn(req);
  if (req.user!.mustChange) throw new HttpError(403, 'password_change_required', 'Choose your own password first.');
  if (roles.length && !roles.includes(req.user!.role))
    throw new HttpError(403, 'forbidden', 'You do not have access to this.');
};

/** Records who did what. Deliberately never stores medical details. */
export function audit({ db }: Ctx, req: FastifyRequest, action: string, entity: string, id: number | null, userId = req.user?.id ?? null) {
  db.prepare('INSERT INTO audit_log (at,user_id,action,entity,entity_id,ip) VALUES (?,?,?,?,?,?)')
    .run(new Date().toISOString(), userId, action, entity, id, req.ip);
}

export const idParam = (req: FastifyRequest) =>
  z.object({ id: z.coerce.number().int().positive() }).parse(req.params).id;

export const isUniqueViolation = (err: unknown) =>
  err instanceof Error && /UNIQUE constraint failed/.test(err.message);

export const text = (label: string, min: number, max: number) =>
  z.string({ error: `${label} is required.` }).trim()
    .min(min, min > 1 ? `${label} must be at least ${min} characters.` : `${label} is required.`)
    .max(max, `${label} must be at most ${max} characters.`);
export const password = z.string({ error: 'Password is required.' })
  .min(12, 'Use at least 12 characters.').max(128, 'Use at most 128 characters.');
export const email = z.string({ error: 'Email is required.' }).trim().toLowerCase().max(254)
  .pipe(z.email('Enter a valid email address.'));
