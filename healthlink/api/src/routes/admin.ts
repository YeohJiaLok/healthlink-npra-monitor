import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit, email, HttpError, idParam, isUniqueViolation, notFound, password, requireRole, text, type Ctx } from '../context.ts';
import { ROLES, transaction, type Role } from '../db.ts';
import { hashPassword } from '../security.ts';

interface UserView { id: number; email: string; name: string; role: Role; doctorId: number | null; active: number; createdAt: string }
const SQL = 'SELECT id,email,name,role,doctor_id AS doctorId,active,created_at AS createdAt FROM users';
const shape = {
  name: text('Name', 2, 80), role: z.enum(ROLES),
  doctorId: z.number().int().positive().nullable().default(null), active: z.boolean().default(true),
};
const linked = (b: { role: Role; doctorId: number | null }) => (b.role === 'doctor') === (b.doctorId !== null);
const linkError = { path: ['doctorId'], error: 'Link a doctor profile for the doctor role only.' };
const createBody = z.strictObject({ ...shape, email, password }).refine(linked, linkError);
const updateBody = z.strictObject({ ...shape, password: password.optional() }).refine(linked, linkError);

export function adminRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db } = ctx;
  const admin = { preHandler: requireRole('admin') };
  const get = (id: number) => {
    const row = db.prepare(`${SQL} WHERE id = ?`).get(id) as unknown as UserView | undefined;
    if (!row) throw notFound('User');
    return { ...row, active: !!row.active };
  };
  const friendly = <T>(write: () => T): T => {
    try { return write(); } catch (err) {
      if (isUniqueViolation(err)) {
        const field = (err as Error).message.includes('doctor_id') ? 'doctorId' : 'email';
        throw new HttpError(409, 'duplicate', field === 'email' ? 'That email is already in use.' : 'That doctor profile already has a login.', { [field]: 'Already in use.' });
      }
      if (err instanceof Error && /FOREIGN KEY/.test(err.message)) throw notFound('Doctor');
      throw err;
    }
  };

  app.get('/users', admin, async () =>
    (db.prepare(`${SQL} ORDER BY id LIMIT 500`).all() as unknown as UserView[]).map((u) => ({ ...u, active: !!u.active })));

  app.post('/users', admin, async (req, reply) => {
    const b = createBody.parse(req.body), hash = await hashPassword(b.password);
    const id = friendly(() => Number(db.prepare(
      'INSERT INTO users (email,name,password_hash,role,doctor_id,active,must_change,created_at) VALUES (?,?,?,?,?,?,1,?)')
      .run(b.email, b.name, hash, b.role, b.doctorId, +b.active, new Date().toISOString()).lastInsertRowid));
    audit(ctx, req, 'create', 'user', id);
    return reply.code(201).send(get(id));
  });

  app.put('/users/:id', admin, async (req) => {
    const id = idParam(req), b = updateBody.parse(req.body), before = get(id);
    // Prevents an admin from locking everyone out; another admin has to do it.
    if (id === req.user!.id && (b.role !== 'admin' || !b.active))
      throw new HttpError(409, 'self_lockout', 'You cannot remove your own admin access.');
    // A stolen session must not be enough to take over the account.
    if (id === req.user!.id && b.password)
      throw new HttpError(409, 'use_change_password', 'Use Change password in your account menu.', { password: 'Not here.' });
    const hash = b.password ? await hashPassword(b.password) : null;
    friendly(() => transaction(db, () => {
      db.prepare('UPDATE users SET name=?, role=?, doctor_id=?, active=?, password_hash=COALESCE(?,password_hash), must_change=MAX(must_change,?) WHERE id=?')
        .run(b.name, b.role, b.doctorId, +b.active, hash, +!!hash, id);
      if (hash || !b.active || b.role !== before.role) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }));
    audit(ctx, req, 'update', 'user', id);
    return get(id);
  });

  app.delete('/users/:id', admin, async (req, reply) => {
    const id = idParam(req);
    if (id === req.user!.id) throw new HttpError(409, 'self_lockout', 'You cannot deactivate your own account.');
    get(id);
    transaction(db, () => {
      db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    });
    audit(ctx, req, 'deactivate', 'user', id);
    return reply.code(204).send();
  });

  app.get('/audit', admin, async () => db.prepare(`SELECT a.id, a.at, a.action, a.entity, a.entity_id AS entityId, a.ip, u.name AS userName
    FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 200`).all());
}
