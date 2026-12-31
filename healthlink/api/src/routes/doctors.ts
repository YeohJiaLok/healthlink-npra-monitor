import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit, HttpError, idParam, notFound, requireRole, text, type Ctx } from '../context.ts';
import { STATES } from '../db.ts';
import { localHour, slotsFor } from '../time.ts';

export interface DoctorRow {
  id: number; name: string; specialty: string; photo: string | null; registrationNo: string; state: string; area: string; startHour: number; endHour: number; active: number;
}
export const DOCTOR_SQL = `SELECT id,name,specialty,photo,registration_no AS registrationNo,state,area,start_hour AS startHour,end_hour AS endHour,active FROM doctors`;

const hour = z.number().int().min(0).max(24);
const body = z.strictObject({
  name: text('Name', 2, 80), specialty: text('Specialty', 2, 80),
  state: z.enum(STATES, 'Choose a state.'), area: text('Area', 2, 80),
  registrationNo: z.string().trim().max(40, 'Use at most 40 characters.').default(''),
  startHour: hour, endHour: hour, active: z.boolean().default(true),
}).refine((d) => d.startHour < d.endHour, { path: ['endHour'], error: 'Closing hour must be after opening hour.' });

const view = (d: DoctorRow, now = new Date()) => {
  const h = localHour(now);
  return { ...d, active: !!d.active, availableNow: !!d.active && h >= d.startHour && h < d.endHour };
};

export function doctorRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db } = ctx;
  const get = (id: number) => db.prepare(`${DOCTOR_SQL} WHERE id = ?`).get(id) as unknown as DoctorRow | undefined;
  const admin = { preHandler: requireRole('admin') };

  /** Outstanding bookings that a schedule change would strand. */
  const stranded = (id: number, startHour?: number, endHour?: number) => {
    const rows = db.prepare(`SELECT scheduled_at AS at FROM consultations
      WHERE doctor_id = ? AND status = 'Scheduled' AND scheduled_at > ?`).all(id, new Date().toISOString()) as { at: string }[];
    return rows.filter(({ at }) => {
      const h = localHour(new Date(at));
      return startHour === undefined || h < startHour || h + 0.5 > endHour!;
    }).length;
  };
  const refuseIf = (count: number) => {
    if (count) throw new HttpError(409, 'has_bookings', `${count} upcoming consultation(s) would be affected. Cancel or move them first.`);
  };

  // Public directory. Admins also see inactive doctors.
  app.get('/doctors', async (req) => {
    const rows = db.prepare(`${DOCTOR_SQL} WHERE active = 1 OR ? ORDER BY id`).all(req.user?.role === 'admin' ? 1 : 0);
    return (rows as unknown as DoctorRow[]).map((d) => view(d));
  });

  app.get('/doctors/:id/slots', { preHandler: requireRole() }, async (req) => {
    const d = get(idParam(req));
    if (!d?.active) throw notFound('Doctor');
    const taken = new Set((db.prepare(`SELECT scheduled_at AS at FROM consultations WHERE status = 'Scheduled' AND (doctor_id = ? OR patient_id = ?)`)
      .all(d.id, req.user!.id) as { at: string }[]).map((r) => r.at));
    return slotsFor(d.startHour, d.endHour, new Date()).filter((s) => !taken.has(s));
  });

  app.post('/doctors', admin, async (req, reply) => {
    const d = body.parse(req.body);
    const id = Number(db.prepare('INSERT INTO doctors (name,specialty,state,area,registration_no,start_hour,end_hour,active) VALUES (?,?,?,?,?,?,?,?)')
      .run(d.name, d.specialty, d.state, d.area, d.registrationNo, d.startHour, d.endHour, +d.active).lastInsertRowid);
    audit(ctx, req, 'create', 'doctor', id);
    return reply.code(201).send(view(get(id)!));
  });

  app.put('/doctors/:id', admin, async (req) => {
    const id = idParam(req), d = body.parse(req.body);
    if (!get(id)) throw notFound('Doctor');
    refuseIf(d.active ? stranded(id, d.startHour, d.endHour) : stranded(id));
    db.prepare('UPDATE doctors SET name=?,specialty=?,state=?,area=?,registration_no=?,start_hour=?,end_hour=?,active=? WHERE id=?')
      .run(d.name, d.specialty, d.state, d.area, d.registrationNo, d.startHour, d.endHour, +d.active, id);
    audit(ctx, req, 'update', 'doctor', id);
    return view(get(id)!);
  });

  // Soft delete: past consultations must keep pointing at the doctor.
  app.delete('/doctors/:id', admin, async (req, reply) => {
    const id = idParam(req);
    if (!get(id)) throw notFound('Doctor');
    refuseIf(stranded(id));
    db.prepare('UPDATE doctors SET active = 0 WHERE id = ?').run(id);
    audit(ctx, req, 'deactivate', 'doctor', id);
    return reply.code(204).send();
  });
}
