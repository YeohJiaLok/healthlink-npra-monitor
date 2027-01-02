import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit, HttpError, idParam, isUniqueViolation, notFound, requireRole, text, type Ctx, type SessionUser } from '../context.ts';
import { transaction } from '../db.ts';
import { slotsFor } from '../time.ts';
import { DOCTOR_SQL, type DoctorRow } from './doctors.ts';
import { certificateBody, issueCertificate } from './records.ts';

interface Row {
  id: number; patientId: number; patientName: string; doctorId: number; doctorName: string; specialty: string; photo: string | null;
  type: 'chat' | 'video'; scheduledAt: string; reason: string; status: 'Scheduled' | 'Completed' | 'Cancelled'; notes: string | null;
}
const SQL = `SELECT c.id, c.patient_id AS patientId, u.name AS patientName, c.doctor_id AS doctorId, d.name AS doctorName,
  d.specialty, d.photo, c.type, c.scheduled_at AS scheduledAt, c.reason, c.status, c.notes
  FROM consultations c JOIN doctors d ON d.id = c.doctor_id JOIN users u ON u.id = c.patient_id`;

const type = z.enum(['chat', 'video'], 'Choose chat or video call.');
const scheduledAt = z.iso.datetime('Choose a time.').transform((s) => new Date(s).toISOString());
const reason = text('Reason for visit', 5, 500);
const createBody = z.strictObject({ doctorId: z.number().int().positive(), type, scheduledAt, reason });
const patientPatch = z.strictObject({ type, scheduledAt, reason }).partial()
  .refine((b) => Object.keys(b).length > 0, 'Nothing to update.');
const doctorPatch = z.strictObject({ status: z.literal('Completed'), notes: text('Notes', 1, 2000), certificate: certificateBody.optional() });

/** Stops one account from holding every free time and shutting other patients out. */
export const MAX_UPCOMING = 5;

export function consultationRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db } = ctx;

  /** Row-level access lives here, once: patients see their own, doctors their list, admins everything. */
  const scope = (u: SessionUser): [string, number[]] =>
    u.role === 'admin' ? ['1=1', []] : u.role === 'doctor' ? ['c.doctor_id = ?', [u.doctorId!]] : ['c.patient_id = ?', [u.id]];
  /** Admins run the schedule; they do not need to read clinical text. */
  const view = (u: SessionUser, r: Row) => (u.role === 'admin' ? { ...r, reason: null, notes: null } : r);
  const find = (u: SessionUser, id: number): Row => {
    const [where, params] = scope(u);
    const row = db.prepare(`${SQL} WHERE c.id = ? AND ${where}`).get(id, ...params) as unknown as Row | undefined;
    if (!row) throw notFound('Consultation'); // same answer whether missing or someone else's
    return row;
  };
  const checkSlot = (doctorId: number, at: string) => {
    const d = db.prepare(`${DOCTOR_SQL} WHERE id = ? AND active = 1`).get(doctorId) as unknown as DoctorRow | undefined;
    if (!d) throw notFound('Doctor');
    if (!slotsFor(d.startHour, d.endHour, new Date()).includes(at))
      throw new HttpError(422, 'invalid_slot', "Choose a time within the doctor's available hours.", { scheduledAt: 'Not an available time.' });
  };
  const guardSlot = <T>(write: () => T): T => {
    try { return write(); } catch (err) {
      if (isUniqueViolation(err))
        throw new HttpError(409, 'slot_taken', 'That time was just taken. Please choose another.', { scheduledAt: 'No longer available.' });
      throw err;
    }
  };
  const mustBeOpen = (r: Row) => {
    if (r.status !== 'Scheduled') throw new HttpError(409, 'not_open', `This consultation is already ${r.status.toLowerCase()}.`);
  };
  const mustBeUpcoming = (r: Row) => {
    if (r.scheduledAt <= new Date().toISOString()) throw new HttpError(409, 'already_started', 'This consultation has already started.');
  };

  app.get('/consultations', { preHandler: requireRole() }, async (req) => {
    const [where, params] = scope(req.user!);
    const rows = db.prepare(`${SQL} WHERE ${where}
      ORDER BY c.status = 'Scheduled' DESC, CASE WHEN c.status = 'Scheduled' THEN c.scheduled_at END ASC, c.scheduled_at DESC
      LIMIT 500`).all(...params) as unknown as Row[];
    return rows.map((r) => view(req.user!, r));
  });

  app.get('/consultations/:id', { preHandler: requireRole() }, async (req) => view(req.user!, find(req.user!, idParam(req))));

  app.post('/consultations', { preHandler: requireRole('patient') }, async (req, reply) => {
    const b = createBody.parse(req.body);
    checkSlot(b.doctorId, b.scheduledAt);
    const now = new Date().toISOString();
    const { n } = db.prepare(`SELECT COUNT(*) AS n FROM consultations WHERE patient_id = ? AND status = 'Scheduled' AND scheduled_at > ?`).get(req.user!.id, now) as { n: number };
    if (n >= MAX_UPCOMING)
      throw new HttpError(409, 'too_many_bookings', `You can have up to ${MAX_UPCOMING} upcoming consultations. Cancel one to book another.`);
    const id = guardSlot(() => Number(db.prepare(`INSERT INTO consultations
      (patient_id,doctor_id,type,scheduled_at,reason,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`)
      .run(req.user!.id, b.doctorId, b.type, b.scheduledAt, b.reason, now, now).lastInsertRowid));
    audit(ctx, req, 'create', 'consultation', id);
    return reply.code(201).send(find(req.user!, id));
  });

  app.patch('/consultations/:id', { preHandler: requireRole('patient', 'doctor') }, async (req) => {
    const user = req.user!, row = find(user, idParam(req)), now = new Date().toISOString();
    mustBeOpen(row);
    if (user.role === 'doctor') {
      const b = doctorPatch.parse(req.body);
      if (row.scheduledAt > now) throw new HttpError(409, 'not_started', 'You can complete this once its start time has passed.');
      const certificate = transaction(db, () => {
        db.prepare('UPDATE consultations SET status=?, notes=?, updated_at=? WHERE id=?').run(b.status, b.notes, now, row.id);
        return b.certificate ? issueCertificate(ctx, row.id, b.certificate) : null;
      });
      audit(ctx, req, 'complete', 'consultation', row.id);
      if (certificate) audit(ctx, req, 'issue', 'certificate', certificate);
    } else {
      const b = { ...row, ...patientPatch.parse(req.body) };
      mustBeUpcoming(row);
      if (b.scheduledAt !== row.scheduledAt) checkSlot(row.doctorId, b.scheduledAt);
      guardSlot(() => db.prepare('UPDATE consultations SET type=?, scheduled_at=?, reason=?, updated_at=? WHERE id=?')
        .run(b.type, b.scheduledAt, b.reason, now, row.id));
      audit(ctx, req, 'update', 'consultation', row.id);
    }
    return find(user, row.id);
  });

  // "Delete" cancels: medical booking history is never erased.
  app.delete('/consultations/:id', { preHandler: requireRole('patient', 'admin') }, async (req, reply) => {
    const row = find(req.user!, idParam(req));
    mustBeOpen(row);
    if (req.user!.role === 'patient') mustBeUpcoming(row);
    db.prepare(`UPDATE consultations SET status='Cancelled', updated_at=? WHERE id=?`).run(new Date().toISOString(), row.id);
    audit(ctx, req, 'cancel', 'consultation', row.id);
    return reply.code(204).send();
  });
}
