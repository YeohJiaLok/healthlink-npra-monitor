import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { audit, HttpError, idParam, isUniqueViolation, notFound, requireRole, text, type Ctx, type SessionUser } from '../context.ts';
import { transaction } from '../db.ts';
import { clinicDate } from '../time.ts';

const optional = (max: number) => z.string().trim().max(max, `Use at most ${max} characters.`).default('');
const profileBody = z.strictObject({
  dateOfBirth: z.union([z.literal(''), z.iso.date('Enter a valid date.').refine((d) => d >= '1900-01-01' && d <= clinicDate(new Date()), 'Enter a date in the past.')]).default(''),
  idNumber: z.union([z.literal(''), z.string().trim().regex(/^[A-Za-z0-9-]{5,20}$/, 'Use 5 to 20 letters, numbers or dashes.')]).default(''),
  phone: z.union([z.literal(''), z.string().trim().regex(/^\+?[0-9 -]{7,20}$/, 'Enter a valid phone number.')]).default(''),
  bloodType: z.enum(['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).default(''),
  allergies: optional(500), conditions: optional(500),
});
export const certificateBody = z.strictObject({
  startDate: z.iso.date('Choose a start date.'),
  days: z.number().int().min(1, 'At least 1 day.').max(14, 'At most 14 days.'),
});

const PROFILE = `SELECT date_of_birth AS dateOfBirth, id_number AS idNumber, phone, blood_type AS bloodType, allergies, conditions
  FROM patient_profiles WHERE user_id = ?`;
const EMPTY = { dateOfBirth: '', idNumber: '', phone: '', bloodType: '', allergies: '', conditions: '' };
const CERTIFICATE = `SELECT m.id, m.serial, m.code, m.consultation_id AS consultationId, m.patient_name AS patientName, m.id_number AS idNumber,
  m.doctor_name AS doctorName, m.registration_no AS registrationNo, m.start_date AS startDate, m.days, m.issued_at AS issuedAt,
  m.revoked_at AS revokedAt, m.revoke_reason AS revokeReason, c.scheduled_at AS visitAt
  FROM medical_certificates m JOIN consultations c ON c.id = m.consultation_id`;
interface Certificate { id: number; serial: string; patientName: string; doctorName: string; startDate: string; days: number; revokedAt: string | null }

/**
 * Issues a certificate for a completed visit. Names and numbers are copied onto it, so a later
 * profile change never alters a document that was already handed to an employer.
 */
export function issueCertificate({ db }: Ctx, consultationId: number, b: z.infer<typeof certificateBody>, now = new Date()): number {
  const v = db.prepare(`SELECT c.status, c.scheduled_at AS at, u.name AS patient, d.name AS doctor, d.registration_no AS reg,
    COALESCE(p.id_number,'') AS idNumber FROM consultations c JOIN users u ON u.id = c.patient_id JOIN doctors d ON d.id = c.doctor_id
    LEFT JOIN patient_profiles p ON p.user_id = u.id WHERE c.id = ?`).get(consultationId) as
    { status: string; at: string; patient: string; doctor: string; reg: string; idNumber: string };
  if (v.status !== 'Completed') throw new HttpError(409, 'not_completed', 'Complete the consultation before issuing a certificate.');
  if (!v.reg) throw new HttpError(409, 'no_registration', 'Your medical registration number is missing. Ask an administrator to add it.');
  const visit = new Date(v.at), next = new Date(visit.getTime() + 86_400_000);
  if (b.startDate < clinicDate(visit) || b.startDate > clinicDate(next))
    throw new HttpError(422, 'invalid_start', 'The certificate must start on the day of the visit or the day after.', { startDate: 'Not allowed.' });
  try {
    const id = Number(db.prepare(`INSERT INTO medical_certificates
      (serial,code,consultation_id,patient_name,id_number,doctor_name,registration_no,start_date,days,issued_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(`pending-${consultationId}`, randomBytes(8).toString('hex').toUpperCase(), consultationId, v.patient, v.idNumber, v.doctor, v.reg,
        b.startDate, b.days, now.toISOString()).lastInsertRowid);
    db.prepare('UPDATE medical_certificates SET serial = ? WHERE id = ?').run(`HL-${clinicDate(now).slice(0, 4)}-${String(id).padStart(6, '0')}`, id);
    return id;
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, 'already_issued', 'A certificate was already issued for this visit. Revoke it first.');
    throw err;
  }
}

export function recordRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, config } = ctx;
  const profile = (userId: number) => db.prepare(PROFILE).get(userId) ?? EMPTY;
  const scope = (u: SessionUser): [string, number] => (u.role === 'doctor' ? ['c.doctor_id = ?', u.doctorId!] : ['c.patient_id = ?', u.id]);
  const find = (req: FastifyRequest, id: number) => {
    const [where, param] = scope(req.user!);
    const row = db.prepare(`${CERTIFICATE} WHERE m.id = ? AND ${where}`).get(id, param) as unknown as Certificate | undefined;
    if (!row) throw notFound('Certificate');
    return { ...row, sample: config.demo };
  };

  app.get('/profile', { preHandler: requireRole('patient') }, async (req) => profile(req.user!.id));
  app.put('/profile', { preHandler: requireRole('patient') }, async (req) => {
    const b = profileBody.parse(req.body);
    db.prepare(`INSERT INTO patient_profiles VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET date_of_birth=excluded.date_of_birth,
      id_number=excluded.id_number, phone=excluded.phone, blood_type=excluded.blood_type, allergies=excluded.allergies,
      conditions=excluded.conditions, updated_at=excluded.updated_at`)
      .run(req.user!.id, b.dateOfBirth, b.idNumber, b.phone, b.bloodType, b.allergies, b.conditions, new Date().toISOString());
    audit(ctx, req, 'update', 'patient_profile', req.user!.id);
    return profile(req.user!.id);
  });

  // A doctor reaches a health profile only through a consultation of their own, and each view is logged.
  app.get('/consultations/:id/patient', { preHandler: requireRole('doctor') }, async (req) => {
    const row = db.prepare('SELECT patient_id AS id FROM consultations WHERE id = ? AND doctor_id = ?').get(idParam(req), req.user!.doctorId) as { id: number } | undefined;
    if (!row) throw notFound('Consultation');
    audit(ctx, req, 'view', 'patient_profile', row.id);
    return profile(row.id);
  });

  app.get('/certificates', { preHandler: requireRole('patient', 'doctor') }, async (req) => {
    const [where, param] = scope(req.user!);
    return (db.prepare(`${CERTIFICATE} WHERE ${where} ORDER BY m.id DESC LIMIT 500`).all(param)).map((c) => ({ ...c, sample: config.demo }));
  });
  app.get('/certificates/:id', { preHandler: requireRole('patient', 'doctor') }, async (req) => find(req, idParam(req)));

  app.post('/consultations/:id/certificate', { preHandler: requireRole('doctor') }, async (req, reply) => {
    const id = idParam(req), b = certificateBody.parse(req.body);
    if (!db.prepare('SELECT 1 FROM consultations WHERE id = ? AND doctor_id = ?').get(id, req.user!.doctorId)) throw notFound('Consultation');
    const certificate = transaction(db, () => issueCertificate(ctx, id, b));
    audit(ctx, req, 'issue', 'certificate', certificate);
    return reply.code(201).send(find(req, certificate));
  });

  // Certificates are never edited or deleted, only revoked.
  app.post('/certificates/:id/revoke', { preHandler: requireRole('doctor') }, async (req) => {
    const row = find(req, idParam(req)), { reason } = z.strictObject({ reason: text('Reason', 3, 200) }).parse(req.body);
    if (row.revokedAt) throw new HttpError(409, 'already_revoked', 'This certificate is already revoked.');
    db.prepare('UPDATE medical_certificates SET revoked_at = ?, revoke_reason = ? WHERE id = ?').run(new Date().toISOString(), reason, row.id);
    audit(ctx, req, 'revoke', 'certificate', row.id);
    return find(req, row.id);
  });

  // Public, for employers: confirms the paper they hold, with the name masked and no medical detail.
  app.get('/certificates/verify/:code', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const code = z.object({ code: z.string().max(40) }).parse(req.params).code.replace(/[^0-9a-f]/gi, '').toUpperCase();
    const c = db.prepare(`${CERTIFICATE} WHERE m.code = ?`).get(code) as unknown as Certificate | undefined;
    if (!c) throw notFound('Certificate');
    return {
      serial: c.serial, patientName: c.patientName.replace(/(\S)\S*/g, '$1***'), doctorName: c.doctorName,
      startDate: c.startDate, days: c.days, valid: !c.revokedAt, sample: config.demo,
    };
  });
}
