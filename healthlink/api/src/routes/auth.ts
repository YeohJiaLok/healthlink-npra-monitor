import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit, createSession, email, endSession, HttpError, isUniqueViolation, password, signedIn, text, type Ctx } from '../context.ts';
import { ROLES, transaction, type Role } from '../db.ts';
import { DUMMY_HASH, hashPassword, verifyPassword } from '../security.ts';

interface UserRow { id: number; email: string; name: string; role: Role; doctorId: number | null; hash: string; active: number; mustChange: number }

export function authRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, config } = ctx;
  const find = (mail: string) => db.prepare(
    `SELECT id,email,name,role,doctor_id AS doctorId,password_hash AS hash,active,must_change AS mustChange FROM users WHERE email = ?`,
  ).get(mail) as UserRow | undefined;
  const view = ({ id, email, name, role, doctorId, mustChange }: UserRow) => ({ id, email, name, role, doctorId, mustChange: !!mustChange });

  // Two limits: per IP + account (guessing one password) and per IP (spraying many).
  const perAccount = app.createRateLimit({
    max: config.loginLimit, timeWindow: '15 minutes',
    keyGenerator: (req) => `${req.ip}|${String((req.body as { email?: unknown } | null)?.email).toLowerCase()}`,
  });
  const perIp = { rateLimit: { max: config.loginLimit * 5, timeWindow: '15 minutes' } };

  app.post('/auth/login', { config: perIp }, async (req, reply) => {
    const body = z.object({ email, password: z.string().min(1, 'Password is required.').max(128), portal: z.enum(ROLES).optional() }).parse(req.body);
    const limit = await perAccount(req);
    if (!limit.isAllowed && limit.isExceeded)
      throw new HttpError(429, 'rate_limited', 'Too many attempts. Please try again in a few minutes.');
    const user = find(body.email);
    const valid = await verifyPassword(body.password, user?.hash ?? DUMMY_HASH);
    if (!user || !valid || !user.active) {
      audit(ctx, req, 'login_failed', 'user', user?.id ?? null, null);
      throw new HttpError(401, 'invalid_credentials', 'Email or password is incorrect.');
    }
    // Each role has its own sign-in page. Only said after the password proved correct, so it reveals nothing to a guesser.
    if (body.portal && body.portal !== user.role) {
      audit(ctx, req, 'login_wrong_page', 'user', user.id, user.id);
      throw new HttpError(403, 'wrong_portal', `This is a ${user.role} account. Please use the ${user.role} sign-in page.`, { portal: user.role });
    }
    endSession(ctx, req, reply);
    const csrf = createSession(ctx, reply, user.id);
    audit(ctx, req, 'login', 'user', user.id, user.id);
    return { user: view(user), csrf };
  });

  app.post('/auth/register', { config: perIp }, async (req, reply) => {
    // Role is not accepted here: self-registration always creates a patient.
    const body = z.strictObject({ name: text('Name', 2, 80), email, password }).parse(req.body);
    const hash = await hashPassword(body.password);
    let id: number;
    try {
      id = Number(db.prepare(`INSERT INTO users (email,name,password_hash,role,created_at) VALUES (?,?,?,'patient',?)`)
        .run(body.email, body.name, hash, new Date().toISOString()).lastInsertRowid);
    } catch (err) {
      if (isUniqueViolation(err))
        throw new HttpError(409, 'email_taken', 'An account with this email already exists.', { email: 'Already registered.' });
      throw err;
    }
    const csrf = createSession(ctx, reply, id);
    audit(ctx, req, 'register', 'user', id, id);
    return reply.code(201).send({ user: view(find(body.email)!), csrf });
  });

  app.get('/auth/me', async (req) => ({ user: req.user, csrf: req.csrf }));

  const perUser = app.createRateLimit({ max: config.loginLimit, timeWindow: '15 minutes', keyGenerator: (req) => `password|${req.user!.id}` });
  app.post('/auth/password', { preHandler: signedIn }, async (req, reply) => {
    const b = z.strictObject({ currentPassword: z.string().min(1, 'Enter your current password.').max(128), newPassword: password }).parse(req.body);
    const limit = await perUser(req);
    if (!limit.isAllowed && limit.isExceeded)
      throw new HttpError(429, 'rate_limited', 'Too many attempts. Please try again in a few minutes.');
    const user = find(req.user!.email)!;
    if (!(await verifyPassword(b.currentPassword, user.hash))) {
      audit(ctx, req, 'password_change_failed', 'user', user.id);
      throw new HttpError(422, 'wrong_password', 'Your current password is incorrect.', { currentPassword: 'Incorrect.' });
    }
    if (b.newPassword === b.currentPassword)
      throw new HttpError(422, 'same_password', 'Choose a password you are not using now.', { newPassword: 'Same as the current one.' });
    const hash = await hashPassword(b.newPassword);
    // Signs out every device, including anyone who knew the old password, then starts a new session here.
    const csrf = transaction(db, () => {
      db.prepare('UPDATE users SET password_hash = ?, must_change = 0 WHERE id = ?').run(hash, user.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
      return createSession(ctx, reply, user.id);
    });
    audit(ctx, req, 'password_change', 'user', user.id);
    return { user: view(find(user.email)!), csrf };
  });

  app.post('/auth/logout', { preHandler: signedIn }, async (req, reply) => {
    audit(ctx, req, 'logout', 'user', req.user!.id);
    endSession(ctx, req, reply);
    return reply.code(204).send();
  });
}
