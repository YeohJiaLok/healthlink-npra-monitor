import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Config } from './config.ts';
import { hashPassword } from './security.ts';
import { clinicDate, clinicTime } from './time.ts';

export const ROLES = ['patient', 'doctor', 'admin'] as const;
export type Role = (typeof ROLES)[number];
export type Db = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS doctors (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  specialty TEXT NOT NULL,
  photo TEXT,
  registration_no TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '',
  start_hour INTEGER NOT NULL DEFAULT 9,
  end_hour INTEGER NOT NULL DEFAULT 22,
  active INTEGER NOT NULL DEFAULT 1,
  CHECK (start_hour >= 0 AND end_hour <= 24 AND start_hour < end_hour)
) STRICT;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('patient','doctor','admin')),
  doctor_id INTEGER UNIQUE REFERENCES doctors(id),
  active INTEGER NOT NULL DEFAULT 1,
  must_change INTEGER NOT NULL DEFAULT 0, -- someone else chose this password
  created_at TEXT NOT NULL,
  CHECK ((role = 'doctor') = (doctor_id IS NOT NULL))
) STRICT;
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS consultations (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES users(id),
  doctor_id INTEGER NOT NULL REFERENCES doctors(id),
  type TEXT NOT NULL CHECK (type IN ('chat','video')),
  scheduled_at TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Scheduled' CHECK (status IN ('Scheduled','Completed','Cancelled')),
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
-- The database, not application code, is what makes double booking impossible.
CREATE UNIQUE INDEX IF NOT EXISTS uq_doctor_slot ON consultations(doctor_id, scheduled_at) WHERE status = 'Scheduled';
CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_slot ON consultations(patient_id, scheduled_at) WHERE status = 'Scheduled';
CREATE TABLE IF NOT EXISTS patient_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  date_of_birth TEXT NOT NULL, id_number TEXT NOT NULL, phone TEXT NOT NULL, blood_type TEXT NOT NULL,
  allergies TEXT NOT NULL, conditions TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS medical_certificates (
  id INTEGER PRIMARY KEY,
  serial TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  consultation_id INTEGER NOT NULL REFERENCES consultations(id),
  patient_name TEXT NOT NULL, id_number TEXT NOT NULL, doctor_name TEXT NOT NULL, registration_no TEXT NOT NULL,
  start_date TEXT NOT NULL,
  days INTEGER NOT NULL CHECK (days BETWEEN 1 AND 14),
  issued_at TEXT NOT NULL,
  revoked_at TEXT, revoke_reason TEXT
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_certificate_visit ON medical_certificates(consultation_id) WHERE revoked_at IS NULL;
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  user_id INTEGER,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id INTEGER,
  ip TEXT
) STRICT;
`;

export const DEMO_PASSWORD = 'HealthLink#2026';

const DEMO_REGISTRATION = `UPDATE doctors SET registration_no = 'DEMO-' || printf('%04d', id) WHERE id <= 3`;

export const STATES = ['Johor', 'Kedah', 'Kelantan', 'Kuala Lumpur', 'Labuan', 'Melaka', 'Negeri Sembilan', 'Pahang', 'Penang',
  'Perak', 'Perlis', 'Putrajaya', 'Sabah', 'Sarawak', 'Selangor', 'Terengganu'] as const;

/** Places the three mockup doctors and adds fictional colleagues, each with a login. */
function seedDirectory(db: Db, hash: string) {
  const place = db.prepare('UPDATE doctors SET state = ?, area = ? WHERE id = ? AND name = ?');
  place.run('Selangor', 'Petaling Jaya', 1, 'Dr. Sarah Lim');
  place.run('Kuala Lumpur', 'Bangsar', 2, 'Dr. Aiman Rashid');
  place.run('Penang', 'Bayan Lepas', 3, 'Dr. Priya Nair');
  const doctor = db.prepare('INSERT INTO doctors (name,specialty,state,area,registration_no) VALUES (?,?,?,?,?)');
  const user = db.prepare(`INSERT INTO users (email,name,password_hash,role,doctor_id,created_at) VALUES (?,?,?,'doctor',?,?)`);
  const colleagues = [
    ['Dr. Nurul Huda', 'Paediatrics', 'Selangor', 'Shah Alam'], ['Dr. Rajesh Kumar', 'Internal Medicine', 'Kuala Lumpur', 'Cheras'],
    ['Dr. Chen Li Ying', 'Dermatology', 'Penang', 'George Town'], ['Dr. Wong Kai Ming', 'Family Medicine', 'Johor', 'Johor Bahru'],
    ['Dr. Farid Hassan', 'General Practitioner', 'Perak', 'Ipoh'], ['Dr. Siti Aminah', 'Family Medicine', 'Kelantan', 'Kota Bharu'],
    ['Dr. Kavitha Menon', 'Internal Medicine', 'Melaka', 'Ayer Keroh'], ['Dr. Jason Liew', 'General Practitioner', 'Sabah', 'Kota Kinabalu'],
    ['Dr. Amelia Unting', 'Paediatrics', 'Sarawak', 'Kuching'],
  ] as const;
  colleagues.forEach(([name, specialty, state, area], i) => {
    const id = Number(doctor.run(name, specialty, state, area, `DEMO-${String(i + 4).padStart(4, '0')}`).lastInsertRowid);
    user.run(`${name.slice(4).toLowerCase().replaceAll(' ', '.')}@healthlink.demo`, name, hash, id, new Date().toISOString());
  });
}

export function transaction<T>(db: Db, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export async function openDb(config: Config): Promise<Db> {
  if (config.dbPath !== ':memory:') mkdirSync(dirname(config.dbPath), { recursive: true });
  const db = new DatabaseSync(config.dbPath, { enableForeignKeyConstraints: true, timeout: 5000 });
  db.exec('PRAGMA journal_mode = WAL');
  db.exec(SCHEMA);
  // Databases created before temporary passwords existed.
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('users') WHERE name = 'must_change'`).get())
    db.exec('ALTER TABLE users ADD COLUMN must_change INTEGER NOT NULL DEFAULT 0');
  // Databases created before medical certificates existed.
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('doctors') WHERE name = 'registration_no'`).get()) {
    db.exec(`ALTER TABLE doctors ADD COLUMN registration_no TEXT NOT NULL DEFAULT ''`);
    if (config.demo) db.exec(DEMO_REGISTRATION);
  }
  // Databases created before doctors had a location.
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('doctors') WHERE name = 'state'`).get()) {
    const hash = await hashPassword(DEMO_PASSWORD);
    transaction(db, () => {
      db.exec(`ALTER TABLE doctors ADD COLUMN state TEXT NOT NULL DEFAULT ''; ALTER TABLE doctors ADD COLUMN area TEXT NOT NULL DEFAULT ''`);
      if (config.demo) seedDirectory(db, hash);
    });
  }
  if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) return db;
  if (config.demo) await seedDemo(db);
  else {
    const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password } = process.env;
    if (!email || !password || password.length < 12)
      throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD (12+ characters) for the first production start.');
    db.prepare(`INSERT INTO users (email,name,password_hash,role,must_change,created_at) VALUES (?,'Administrator',?,'admin',1,?)`)
      .run(email, await hashPassword(password), new Date().toISOString());
  }
  return db;
}

async function seedDemo(db: Db) {
  const now = new Date();
  const hash = await hashPassword(DEMO_PASSWORD);
  transaction(db, () => {
    const doctor = db.prepare('INSERT INTO doctors (id,name,specialty,photo) VALUES (?,?,?,?)');
    doctor.run(1, 'Dr. Sarah Lim', 'General Practitioner', 'sarah');
    doctor.run(2, 'Dr. Aiman Rashid', 'Family Medicine', 'aiman');
    doctor.run(3, 'Dr. Priya Nair', 'Internal Medicine', 'priya');
    db.exec(DEMO_REGISTRATION);
    const user = db.prepare(
      'INSERT INTO users (id,email,name,password_hash,role,doctor_id,created_at) VALUES (?,?,?,?,?,?,?)');
    const add = (id: number, email: string, name: string, role: Role, doctorId: number | null = null) =>
      user.run(id, email, name, hash, role, doctorId, now.toISOString());
    add(1, 'john@healthlink.demo', 'John', 'patient');
    add(2, 'mei@healthlink.demo', 'Mei Tan', 'patient');
    add(3, 'sarah.lim@healthlink.demo', 'Dr. Sarah Lim', 'doctor', 1);
    add(4, 'aiman.rashid@healthlink.demo', 'Dr. Aiman Rashid', 'doctor', 2);
    add(5, 'priya.nair@healthlink.demo', 'Dr. Priya Nair', 'doctor', 3);
    add(6, 'admin@healthlink.demo', 'Alex Admin', 'admin');
    seedDirectory(db, hash);
    const today = clinicTime(now, 0, 15, 30);
    const next = today > now ? today : clinicTime(now, 1, 15, 30);
    const book = db.prepare(`INSERT INTO consultations
      (patient_id,doctor_id,type,scheduled_at,reason,status,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`);
    const add2 = (p: number, d: number, type: string, at: Date, reason: string, status = 'Scheduled', notes: string | null = null) =>
      book.run(p, d, type, at.toISOString(), reason, status, notes, now.toISOString(), now.toISOString());
    add2(1, 1, 'chat', next, 'Fever and sore throat for 2 days.');
    add2(1, 2, 'video', clinicTime(now, -7, 10), 'Follow-up on blood pressure readings.', 'Completed', 'Readings are stable. Continue current routine and review in 3 months.');
    add2(1, 3, 'chat', clinicTime(now, -13, 14), 'Questions about blood test results.', 'Completed', 'Results discussed. No further tests needed.');
    const visit = clinicDate(clinicTime(now, -7, 10));
    db.prepare(`INSERT INTO patient_profiles VALUES (1,'1990-05-14','900514-00-0000','+60 12-000 0000','O+','Penicillin','High blood pressure',?)`).run(now.toISOString());
    db.prepare(`INSERT INTO medical_certificates (serial,code,consultation_id,patient_name,id_number,doctor_name,registration_no,start_date,days,issued_at)
      VALUES (?,?,2,'John','900514-00-0000','Dr. Aiman Rashid','DEMO-0002',?,1,?)`)
      .run(`HL-${visit.slice(0, 4)}-000001`, randomBytes(8).toString('hex').toUpperCase(), visit, clinicTime(now, -7, 10, 30).toISOString());
    // Already started, so the demo doctor has something to complete.
    add2(2, 1, 'video', clinicTime(now, -1, 16), 'Persistent cough at night.');
  });
}
