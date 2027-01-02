import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { Toasts } from '../shared/toasts';
import { Api, type Session } from './api';
import type { Role } from './models';

export const HOME: Record<Role, string> = { patient: '/home', doctor: '/schedule', admin: '/admin' };

export const LOGIN: Record<Role, string> = { patient: '/login', doctor: '/login/doctor', admin: '/login/admin' };

/** Holds only the CSRF token and profile, in memory. The session itself is an httpOnly cookie. */
@Injectable({ providedIn: 'root' })
export class SessionState {
  private readonly state = signal<Session>({ user: null, csrf: null });
  readonly user = computed(() => this.state().user);
  readonly csrf = computed(() => this.state().csrf);
  set(s: Session) { this.state.set(s); }
  clear() { this.state.set({ user: null, csrf: null }); }
}

@Injectable({ providedIn: 'root' })
export class Auth {
  private readonly api = inject(Api);
  private readonly session = inject(SessionState);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  readonly user = this.session.user;
  /** True right after registering, until the success dialog is dismissed. */
  readonly justRegistered = signal(false);

  async restore() { try { this.session.set(await this.api.me()); } catch { this.session.clear(); } }
  async login(email: string, password: string, portal: Role) { this.enter(await this.api.login(email, password, portal)); this.toasts.show(`Login successful. Welcome back, ${this.user()!.name}.`); }
  async register(name: string, email: string, password: string) { this.enter(await this.api.register(name, email, password)); this.justRegistered.set(true); }
  async changePassword(current: string, next: string) { this.enter(await this.api.changePassword(current, next)); this.toasts.show('Password changed. Other devices were signed out.'); }
  async logout() {
    const role = this.user()?.role ?? 'patient';
    await this.api.logout();
    this.session.clear();
    await this.router.navigateByUrl(LOGIN[role]);
  }
  private enter(s: Session) {
    this.session.set(s);
    void this.router.navigateByUrl(HOME[s.user!.role]);
  }
}

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const session = inject(SessionState), router = inject(Router), toasts = inject(Toasts);
  const csrf = session.csrf();
  const out = csrf && req.method !== 'GET' ? req.clone({ setHeaders: { 'X-CSRF-Token': csrf } }) : req;
  return next(out).pipe(catchError((err: HttpErrorResponse) => {
    const user = session.user();
    if (err.status === 401 && user) {
      session.clear();
      toasts.show('Your session has ended. Please sign in again.', 'error');
      void router.navigateByUrl(LOGIN[user.role]);
    }
    return throwError(() => err);
  }));
};

/** Convenience only: the API enforces the same roles on every request. */
export const allow = (...roles: Role[]): CanActivateFn => () => {
  const user = inject(SessionState).user(), router = inject(Router);
  if (user?.mustChange) return router.parseUrl('/account/password');
  return !user ? router.parseUrl(LOGIN[roles[0]]) : roles.includes(user.role) || router.parseUrl(HOME[user.role]);
};
export const signedIn: CanActivateFn = () => !!inject(SessionState).user() || inject(Router).parseUrl('/login');
export const landing: CanActivateFn = () => {
  const user = inject(SessionState).user();
  return inject(Router).parseUrl(user ? HOME[user.role] : '/login');
};
export const signedOutOnly: CanActivateFn = () => {
  const user = inject(SessionState).user();
  return !user || inject(Router).parseUrl(HOME[user.role]);
};
