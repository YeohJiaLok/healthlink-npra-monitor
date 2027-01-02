import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { AdminUser, AuditEntry, BookingInput, Certificate, CertificateInput, Consultation, Doctor, DoctorInput, Profile, Role, User, UserInput, Verification } from './models';

export interface Session { user: User | null; csrf: string | null }

@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);
  private send<T>(method: string, path: string, body?: unknown): Promise<T> {
    return firstValueFrom(this.http.request<T>(method, `/api${path}`, { body }));
  }

  me = () => this.send<Session>('GET', '/auth/me');
  login = (email: string, password: string, portal: Role) => this.send<Session>('POST', '/auth/login', { email, password, portal });
  register = (name: string, email: string, password: string) => this.send<Session>('POST', '/auth/register', { name, email, password });
  changePassword = (currentPassword: string, newPassword: string) => this.send<Session>('POST', '/auth/password', { currentPassword, newPassword });
  logout = () => this.send<void>('POST', '/auth/logout');

  doctors = () => this.send<Doctor[]>('GET', '/doctors');
  slots = (doctorId: number) => this.send<string[]>('GET', `/doctors/${doctorId}/slots`);
  saveDoctor = (id: number | null, d: DoctorInput) => id ? this.send<Doctor>('PUT', `/doctors/${id}`, d) : this.send<Doctor>('POST', '/doctors', d);
  removeDoctor = (id: number) => this.send<void>('DELETE', `/doctors/${id}`);

  consultations = () => this.send<Consultation[]>('GET', '/consultations');
  book = (doctorId: number, b: BookingInput) => this.send<Consultation>('POST', '/consultations', { doctorId, ...b });
  reschedule = (id: number, b: BookingInput) => this.send<Consultation>('PATCH', `/consultations/${id}`, b);
  complete = (id: number, notes: string, certificate?: CertificateInput) => this.send<Consultation>('PATCH', `/consultations/${id}`, { status: 'Completed', notes, certificate });

  profile = () => this.send<Profile>('GET', '/profile');
  saveProfile = (p: Profile) => this.send<Profile>('PUT', '/profile', p);
  patientOf = (consultationId: number) => this.send<Profile>('GET', `/consultations/${consultationId}/patient`);
  certificates = () => this.send<Certificate[]>('GET', '/certificates');
  certificate = (id: number) => this.send<Certificate>('GET', `/certificates/${id}`);
  issueCertificate = (consultationId: number, c: CertificateInput) => this.send<Certificate>('POST', `/consultations/${consultationId}/certificate`, c);
  revokeCertificate = (id: number, reason: string) => this.send<Certificate>('POST', `/certificates/${id}/revoke`, { reason });
  verify = (code: string) => this.send<Verification>('GET', `/certificates/verify/${encodeURIComponent(code)}`);
  cancel = (id: number) => this.send<void>('DELETE', `/consultations/${id}`);

  users = () => this.send<AdminUser[]>('GET', '/users');
  saveUser = (id: number | null, u: UserInput) => id ? this.send<AdminUser>('PUT', `/users/${id}`, u) : this.send<AdminUser>('POST', '/users', u);
  removeUser = (id: number) => this.send<void>('DELETE', `/users/${id}`);
  audit = () => this.send<AuditEntry[]>('GET', '/audit');
}

export function errorMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 0 || err.status >= 502) return 'Cannot reach HealthLink. Check your connection and try again.';
    return err.error?.error?.message ?? 'Something went wrong. Please try again.';
  }
  return 'Something went wrong. Please try again.';
}
/** Set when a correct password was used on another role's sign-in page. */
export const correctPortal = (err: unknown): Role | null =>
  errorCode(err) === 'wrong_portal' ? (err as HttpErrorResponse).error.error.fields.portal : null;
export const errorCode = (err: unknown): string | undefined =>
  err instanceof HttpErrorResponse ? err.error?.error?.code : undefined;
