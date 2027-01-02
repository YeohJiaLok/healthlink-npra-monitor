import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { DEMO_PASSWORD } from '../src/db.ts';

const base = { production: false, demo: true, dbPath: ':memory:', origins: ['http://localhost:4200'], loginLimit: 100, webRoot: '/nonexistent' };
let app: FastifyInstance;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

async function login(email: string, password = DEMO_PASSWORD, target = app) {
  const res = await target.inject({ method: 'POST', url: '/auth/login', payload: { email, password } });
  assert.equal(res.statusCode, 200, res.body);
  const cookie = `hl_session=${res.cookies[0]!.value}`, { csrf } = res.json();
  return (method: Method, url: string, payload?: object, headers: Record<string, string> = {}) =>
    target.inject({ method, url, payload, headers: { cookie, 'x-csrf-token': csrf, ...headers } });
}
type Client = Awaited<ReturnType<typeof login>>;
let john: Client, mei: Client, sarah: Client, aiman: Client, admin: Client;
const booking = (doctorId: number, scheduledAt: string) => ({ doctorId, type: 'chat', scheduledAt, reason: 'Fever for two days' });
const lastSlot = async (c: Client, id: number, back = 1): Promise<string> => (await c('GET', `/doctors/${id}/slots`)).json().at(-back);

before(async () => {
  app = await buildApp(base);
  [john, mei, sarah, aiman, admin] = await Promise.all(
    ['john', 'mei', 'sarah.lim', 'aiman.rashid', 'admin'].map((n) => login(`${n}@healthlink.demo`))) as [Client, Client, Client, Client, Client];
});
after(() => app.close());

describe('brief', () => {
  it('lists doctors without signing in, at both paths', async () => {
    for (const url of ['/doctors', '/api/doctors']) {
      const res = await app.inject(url);
      assert.deepEqual(res.json().slice(0, 3).map((d: { name: string }) => d.name), ['Dr. Sarah Lim', 'Dr. Aiman Rashid', 'Dr. Priya Nair']);
    }
  });
  it('books, reads, reschedules and cancels', async () => {
    const at = await lastSlot(john, 2);
    const made = await john('POST', '/consultations', booking(2, at));
    assert.equal(made.statusCode, 201, made.body);
    const { id } = made.json();
    assert.ok((await john('GET', '/consultations')).json().some((c: { id: number }) => c.id === id));
    const next = await lastSlot(john, 2, 1);
    assert.notEqual(next, at);
    const moved = await john('PATCH', `/consultations/${id}`, { scheduledAt: next, type: 'video' });
    assert.deepEqual([moved.json().scheduledAt, moved.json().type], [next, 'video']);
    assert.equal((await john('DELETE', `/consultations/${id}`)).statusCode, 204);
    assert.equal((await john('GET', `/consultations/${id}`)).json().status, 'Cancelled');
    assert.equal((await john('DELETE', `/consultations/${id}`)).statusCode, 409);
  });
  it('validates input with field messages', async () => {
    const res = await john('POST', '/consultations', { doctorId: 1, type: 'fax', scheduledAt: 'x', reason: '' });
    assert.equal(res.statusCode, 400);
    assert.deepEqual(Object.keys(res.json().error.fields).sort(), ['reason', 'scheduledAt', 'type']);
  });
  it('rejects past, off-grid and out-of-hours times', async () => {
    const at = await lastSlot(john, 1);
    for (const ms of [-30 * 864e5, 60_000, 30 * 60_000]) {
      const res = await john('POST', '/consultations', booking(1, new Date(Date.parse(at) + ms).toISOString()));
      assert.equal(res.statusCode, 422);
    }
  });
  it('limits how many times one patient can hold', async () => {
    const free = await buildApp(base), c = await login('mei@healthlink.demo', DEMO_PASSWORD, free);
    const slots = (await c('GET', '/doctors/4/slots')).json() as string[], codes: number[] = [], ids: number[] = [];
    for (const at of slots.slice(-7)) {
      const res = await c('POST', '/consultations', booking(4, at));
      codes.push(res.statusCode);
      if (res.statusCode === 201) ids.push(res.json().id);
    }
    assert.deepEqual(codes, [201, 201, 201, 201, 201, 409, 409]);
    await c('DELETE', `/consultations/${ids[0]}`);
    assert.equal((await c('POST', '/consultations', booking(4, slots.at(-1)!))).statusCode, 201);
    await free.close();
  });
  it('lets only one of two simultaneous bookings win', async () => {
    const at = await lastSlot(john, 3);
    const codes = (await Promise.all([john, mei].map((c) => c('POST', '/consultations', booking(3, at))))).map((r) => r.statusCode);
    assert.deepEqual(codes.sort(), [201, 409]);
  });
});

describe('access control', () => {
  it('denies every protected route to anonymous callers', async () => {
    for (const [method, url] of [['GET', '/consultations'], ['POST', '/consultations'], ['GET', '/doctors/1/slots'], ['POST', '/doctors'],
      ['PUT', '/doctors/1'], ['DELETE', '/doctors/1'], ['GET', '/users'], ['POST', '/users'], ['PUT', '/users/1'], ['DELETE', '/users/1'],
      ['GET', '/audit'], ['PATCH', '/consultations/1'], ['DELETE', '/consultations/1']] as [Method, string][])
      assert.equal((await app.inject({ method, url })).statusCode, 401, `${method} ${url}`);
  });
  it('denies admin routes to patients and doctors', async () => {
    for (const c of [john, sarah])
      for (const [m, u] of [['GET', '/users'], ['POST', '/users'], ['PUT', '/users/1'], ['DELETE', '/users/2'], ['GET', '/audit'],
        ['POST', '/doctors'], ['PUT', '/doctors/1'], ['DELETE', '/doctors/1']] as [Method, string][])
        assert.equal((await c(m, u, m === 'GET' ? undefined : {})).statusCode, 403, `${m} ${u}`);
  });
  it("hides other people's consultations", async () => {
    assert.equal((await mei('GET', '/consultations/1')).statusCode, 404);
    assert.equal((await mei('DELETE', '/consultations/1')).statusCode, 404);
    assert.equal((await aiman('GET', '/consultations/1')).statusCode, 404);
    assert.equal((await aiman('PATCH', '/consultations/4', { status: 'Completed', notes: 'x' })).statusCode, 404);
  });
  it('keeps clinical text from admins', async () => {
    const list = (await admin('GET', '/consultations')).json();
    assert.ok(list.length >= 4 && list.every((c: { reason: unknown; notes: unknown }) => c.reason === null && c.notes === null));
  });
  it('lets the doctor complete a started visit only', async () => {
    assert.equal((await sarah('PATCH', '/consultations/1', { status: 'Completed', notes: 'ok' })).statusCode, 409);
    assert.equal((await sarah('PATCH', '/consultations/4', { status: 'Completed', notes: 'Rest and fluids.' })).json().status, 'Completed');
    assert.equal((await john('PATCH', '/consultations/1', { status: 'Completed', notes: 'x' })).statusCode, 400);
  });
  it('ignores attempts to self-register as admin', async () => {
    const payload = { name: 'Eve', email: 'eve@example.com', password: 'long-enough-pass', role: 'admin' };
    assert.equal((await app.inject({ method: 'POST', url: '/auth/register', payload })).statusCode, 400);
  });
});

describe('sessions', () => {
  it('sets a hardened cookie and stores no readable token', async () => {
    const res = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'mei@healthlink.demo', password: DEMO_PASSWORD } });
    const c = res.cookies[0]!;
    assert.deepEqual([c.httpOnly, c.sameSite], [true, 'Strict']);
    assert.ok(!res.body.includes(c.value) && !res.body.includes('hash'));
  });
  it('blocks missing CSRF token and foreign origin', async () => {
    const at = await lastSlot(john, 1);
    assert.equal((await john('POST', '/consultations', booking(1, at), { 'x-csrf-token': 'no' })).json().error.code, 'bad_csrf');
    assert.equal((await john('POST', '/consultations', booking(1, at), { origin: 'https://evil.example' })).json().error.code, 'bad_origin');
  });
  it('gives the same answer for unknown user and wrong password', async () => {
    const [a, b] = await Promise.all(['john@healthlink.demo', 'nobody@example.com'].map((email) =>
      app.inject({ method: 'POST', url: '/auth/login', payload: { email, password: 'wrong' } })));
    assert.equal(a!.statusCode, 401);
    assert.equal(a!.body, b!.body);
  });
  it('accepts each account only on its own sign-in page', async () => {
    const accounts = { patient: 'mei', doctor: 'priya.nair', admin: 'admin' };
    for (const [role, name] of Object.entries(accounts))
      for (const portal of Object.keys(accounts)) {
        const res = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: `${name}@healthlink.demo`, password: DEMO_PASSWORD, portal } });
        assert.equal(res.statusCode, role === portal ? 200 : 403, `${role} at ${portal}`);
        assert.equal(res.cookies.length > 0, role === portal);
      }
    const wrong = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'admin@healthlink.demo', password: 'bad', portal: 'patient' } });
    assert.equal(wrong.json().error.code, 'invalid_credentials');
  });
  it('logs out for real', async () => {
    const c = await login('mei@healthlink.demo');
    assert.equal((await c('POST', '/auth/logout')).statusCode, 204);
    assert.equal((await c('GET', '/consultations')).statusCode, 401);
  });
  it('limits password guessing', async () => {
    const strict = await buildApp({ ...base, loginLimit: 3 });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++)
      codes.push((await strict.inject({ method: 'POST', url: '/auth/login', payload: { email: 'john@healthlink.demo', password: 'bad' } })).statusCode);
    assert.deepEqual(codes, [401, 401, 401, 429, 429]);
    await login('mei@healthlink.demo', DEMO_PASSWORD, strict); // other accounts unaffected
    await strict.close();
  });
});

describe('admin CRUD', () => {
  it('manages doctors and protects booked ones', async () => {
    const body = { name: 'Dr. New', specialty: 'Dermatology', state: 'Kedah', area: 'Alor Setar', startHour: 9, endHour: 17, active: true };
    const { id } = (await admin('POST', '/doctors', body)).json();
    assert.equal((await admin('PUT', `/doctors/${id}`, { ...body, specialty: 'ENT' })).json().specialty, 'ENT');
    assert.equal((await admin('DELETE', `/doctors/${id}`)).statusCode, 204);
    assert.ok(!(await app.inject('/doctors')).json().some((d: { id: number }) => d.id === id));
    assert.equal((await admin('DELETE', '/doctors/1')).json().error.code, 'has_bookings');
    assert.equal((await admin('PUT', '/doctors/1', { ...body, endHour: 12 })).json().error.code, 'has_bookings');
    assert.equal((await admin('POST', '/doctors', { ...body, endHour: 8 })).statusCode, 400);
    assert.ok((await admin('POST', '/doctors', { ...body, state: 'Atlantis' })).json().error.fields.state);
  });
  it('manages users and revokes access at once', async () => {
    const u = { name: 'Temp', email: 'temp@example.com', password: 'a-long-password', role: 'patient' };
    const { id } = (await admin('POST', '/users', u)).json();
    assert.equal((await admin('POST', '/users', u)).statusCode, 409);
    const c = await login(u.email, u.password);
    assert.equal((await c('GET', '/consultations')).statusCode, 403);
    assert.equal((await c('GET', '/auth/me')).json().user.mustChange, true);
    assert.equal((await admin('DELETE', `/users/${id}`)).statusCode, 204);
    assert.equal((await c('GET', '/consultations')).statusCode, 401);
  });
  it('makes people replace a password someone else chose', async () => {
    const u = { name: 'New Staff', email: 'staff@example.com', password: 'chosen-by-admin', role: 'patient' };
    const { id } = (await admin('POST', '/users', u)).json();
    const c = await login(u.email, u.password), elsewhere = await login(u.email, u.password);
    for (const url of ['/consultations', '/profile', '/certificates', '/doctors/1/slots'])
      assert.equal((await c('GET', url)).json().error.code, 'password_change_required', url);
    const change = (currentPassword: string, newPassword: string) => c('POST', '/auth/password', { currentPassword, newPassword });
    assert.equal((await change('not-the-password', 'my-own-password')).json().error.code, 'wrong_password');
    assert.equal((await change(u.password, u.password)).json().error.code, 'same_password');
    assert.equal((await change(u.password, 'short')).statusCode, 400);
    const done = await change(u.password, 'my-own-password');
    assert.equal(done.json().user.mustChange, false);
    assert.ok(done.cookies[0]!.value && done.cookies[0]!.httpOnly);
    for (const old of [c, elsewhere]) assert.equal((await old('GET', '/auth/me')).json().user, null); // every old session ends
    assert.equal((await app.inject({ method: 'POST', url: '/auth/login', payload: { email: u.email, password: u.password } })).statusCode, 401);
    assert.equal((await (await login(u.email, 'my-own-password'))('GET', '/profile')).statusCode, 200);
    await admin('PUT', `/users/${id}`, { name: u.name, role: 'patient', password: 'reset-by-admin' });
    assert.equal((await (await login(u.email, 'reset-by-admin'))('GET', '/profile')).statusCode, 403);
    assert.equal((await admin('PUT', '/users/6', { name: 'Alex', role: 'admin', password: 'without-current-one' })).json().error.code, 'use_change_password');
    assert.equal((await app.inject({ method: 'POST', url: '/auth/password', payload: {} })).statusCode, 401);
  });
  it('refuses self-lockout and records an audit trail', async () => {
    assert.equal((await admin('DELETE', '/users/6')).json().error.code, 'self_lockout');
    assert.equal((await admin('PUT', '/users/6', { name: 'Alex', role: 'patient' })).json().error.code, 'self_lockout');
    const log = await admin('GET', '/audit');
    assert.ok(log.json().length > 5 && !log.body.includes('Fever'));
  });
});

describe('patient records', () => {
  const day = (iso: string, plus = 0) => new Date(Date.parse(iso) + 8 * 36e5 + plus * 864e5).toISOString().slice(0, 10);
  let fresh: FastifyInstance, p: Client, other: Client, doc: Client, otherDoc: Client, boss: Client;
  before(async () => {
    fresh = await buildApp(base);
    [other, p, doc, otherDoc, boss] = await Promise.all(['john', 'mei', 'sarah.lim', 'aiman.rashid', 'admin'].map((n) => login(`${n}@healthlink.demo`, DEMO_PASSWORD, fresh))) as [Client, Client, Client, Client, Client];
  });
  after(() => fresh.close());

  it('saves a profile that only the patient and their doctor can read, and logs the view', async () => {
    const body = { dateOfBirth: '1995-02-03', idNumber: '950203-00-0000', phone: '+60 12-345 6789', bloodType: 'A+', allergies: 'Peanuts', conditions: '' };
    assert.equal((await p('PUT', '/profile', body)).statusCode, 200);
    assert.deepEqual((await p('GET', '/profile')).json(), body);
    assert.equal((await doc('GET', '/consultations/4/patient')).json().allergies, 'Peanuts');
    assert.equal((await otherDoc('GET', '/consultations/4/patient')).statusCode, 404);
    for (const c of [boss, other]) assert.equal((await c('GET', '/consultations/4/patient')).statusCode, 403);
    const log = (await boss('GET', '/audit'));
    assert.ok(log.json().some((a: { action: string; entity: string }) => a.action === 'view' && a.entity === 'patient_profile') && !log.body.includes('Peanuts'));
    assert.equal((await p('PUT', '/profile', { ...body, dateOfBirth: '2999-01-01' })).statusCode, 400);
  });
  it('issues, verifies and revokes a certificate', async () => {
    const at: string = (await p('GET', '/consultations/4')).json().scheduledAt, cert = { startDate: day(at), days: 2 };
    assert.equal((await doc('POST', '/consultations/4/certificate', cert)).json().error.code, 'not_completed');
    const bad = await doc('PATCH', '/consultations/4', { status: 'Completed', notes: 'Rest.', certificate: { ...cert, startDate: day(at, -3) } });
    assert.equal(bad.json().error.code, 'invalid_start');
    assert.equal((await p('GET', '/consultations/4')).json().status, 'Scheduled'); // rolled back together
    assert.equal((await doc('PATCH', '/consultations/4', { status: 'Completed', notes: 'Rest.', certificate: cert })).statusCode, 200);
    const [mc] = (await p('GET', '/certificates')).json();
    assert.deepEqual([mc.days, mc.idNumber, mc.registrationNo, mc.sample], [2, '950203-00-0000', 'DEMO-0001', true]);
    assert.match(mc.serial, /^HL-\d{4}-\d{6}$/);
    assert.equal((await doc('POST', '/consultations/4/certificate', cert)).json().error.code, 'already_issued');
    for (const c of [other, otherDoc]) assert.equal((await c('GET', `/certificates/${mc.id}`)).statusCode, 404);
    assert.equal((await boss('GET', '/certificates')).statusCode, 403);
    assert.equal((await p('POST', `/certificates/${mc.id}/revoke`, { reason: 'nope' })).statusCode, 403);

    const check = await fresh.inject(`/certificates/verify/${mc.code.match(/.{4}/g).join('-').toLowerCase()}`);
    assert.deepEqual([check.json().valid, check.json().patientName], [true, 'M*** T***']);
    assert.ok(!check.body.includes('950203') && !check.body.includes('Rest'));
    assert.ok((await doc('POST', `/certificates/${mc.id}/revoke`, { reason: 'Wrong dates' })).json().revokedAt);
    assert.equal((await fresh.inject(`/certificates/verify/${mc.code}`)).json().valid, false);
    assert.equal((await fresh.inject('/certificates/verify/0000')).statusCode, 404);
    assert.equal((await doc('POST', '/consultations/4/certificate', { ...cert, days: 1 })).statusCode, 201);
  });
});
