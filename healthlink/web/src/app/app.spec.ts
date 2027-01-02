import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { routes } from './app.routes';
import { Api } from './core/api';
import { authInterceptor, SessionState } from './core/auth';
import { clinicDate, groupSlots, hourLabel, periodLabel, whenLabel } from './core/format';
import type { Role } from './core/models';
import { bookingForm } from './shared/booking-fields';

const now = new Date('2026-09-10T01:00:00Z'); // 9:00 AM in Malaysia

describe('format', () => {
  it('shows Malaysian time', () => {
    expect(whenLabel('2026-09-10T07:30:00Z', now)).toBe('Today, 3:30 PM');
    expect(whenLabel('2026-09-10T16:30:00Z', now)).toBe('Tomorrow, 12:30 AM');
    expect(whenLabel('2026-09-02T06:00:00Z', now)).toMatch(/^02 Sept? 2026, 2:00 PM$/);
  });
  it('groups slots by day', () => {
    expect(groupSlots(['2026-09-10T07:30:00Z', '2026-09-11T07:30:00Z'], now).map((g) => g.day)).toEqual(['Today', 'Tomorrow']);
  });
  it('labels certificate periods', () => {
    expect(periodLabel('2026-12-31', 1)).toBe('31 Dec 2026');
    expect(periodLabel('2026-12-31', 2)).toBe('31 Dec 2026 to 01 Jan 2027');
    expect(clinicDate('2026-12-30T16:30:00Z')).toBe('2026-12-31');
  });
  it('labels hours', () => expect([0, 9, 12, 22, 24].map(hourLabel)).toEqual(['12am', '9am', '12pm', '10pm', '12am']));
});

describe('booking form', () => {
  it('needs a time and a real reason', () => {
    const f = bookingForm();
    f.setValue({ type: 'chat', scheduledAt: 'x', reason: '       ' });
    expect(f.valid).toBe(false);
    f.controls.reason.setValue('Fever');
    expect(f.valid).toBe(true);
    f.controls.reason.setValue('a'.repeat(501));
    expect(f.valid).toBe(false);
  });
});

describe('access', () => {
  const setup = (role: Role | null) => {
    TestBed.configureTestingModule({ providers: [provideRouter(routes), provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting()] });
    if (role) TestBed.inject(SessionState).set({ user: { id: 1, name: 'A', email: 'a@b.c', role, doctorId: null, mustChange: false }, csrf: 'token' });
    return TestBed.inject(Router);
  };
  const cases: [Role | null, string, string][] = [
    [null, '/admin', '/login/admin'], [null, '/schedule', '/login/doctor'], [null, '/home', '/login'], [null, '/', '/login'], ['patient', '/admin', '/home'], ['doctor', '/home', '/schedule'], ['admin', '/', '/admin'], ['patient', '/login', '/home']];
  for (const [role, from, to] of cases)
    it(`${role ?? 'visitor'} opening ${from} lands on ${to}`, async () => {
      const router = setup(role);
      await router.navigateByUrl(from);
      expect(router.url).toBe(to);
    });
  it('sends the CSRF token on writes and signs out on 401', async () => {
    const router = setup('patient'), http = TestBed.inject(HttpTestingController);
    const done = TestBed.inject(Api).cancel(1).catch(() => 'failed');
    const req = http.expectOne('/api/consultations/1');
    expect(req.request.headers.get('X-CSRF-Token')).toBe('token');
    req.flush({}, { status: 401, statusText: 'Unauthorized' });
    await done;
    expect(TestBed.inject(SessionState).user()).toBeNull();
    await vi.waitFor(() => expect(router.url).toBe('/login'));
  });
});
