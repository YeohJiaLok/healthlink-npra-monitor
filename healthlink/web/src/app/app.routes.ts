import { Routes } from '@angular/router';
import { allow, landing, signedIn, signedOutOnly } from './core/auth';

export const routes: Routes = [
  { path: '', pathMatch: 'full', canActivate: [landing], children: [] },
  { path: 'login', title: 'Sign in | HealthLink', data: { portal: 'patient', mode: 'login' }, canActivate: [signedOutOnly], loadComponent: () => import('./pages/login').then((m) => m.Login) },
  { path: 'login/doctor', title: 'Doctor sign in | HealthLink', data: { portal: 'doctor', mode: 'login' }, canActivate: [signedOutOnly], loadComponent: () => import('./pages/login').then((m) => m.Login) },
  { path: 'login/admin', title: 'Admin sign in | HealthLink', data: { portal: 'admin', mode: 'login' }, canActivate: [signedOutOnly], loadComponent: () => import('./pages/login').then((m) => m.Login) },
  { path: 'register', title: 'Create account | HealthLink', data: { portal: 'patient', mode: 'register' }, canActivate: [signedOutOnly], loadComponent: () => import('./pages/login').then((m) => m.Login) },
  { path: 'home', title: 'Consult a Doctor | HealthLink', canActivate: [allow('patient')], loadComponent: () => import('./pages/home').then((m) => m.Home) },
  { path: 'my-consultations', title: 'My Consultations | HealthLink', canActivate: [allow('patient')], loadComponent: () => import('./pages/my-consultations').then((m) => m.MyConsultations) },
  { path: 'records', title: 'My Records | HealthLink', canActivate: [allow('patient')], loadComponent: () => import('./pages/records').then((m) => m.Records) },
  { path: 'records/certificate/:id', title: 'Medical certificate | HealthLink', canActivate: [allow('patient')], loadComponent: () => import('./pages/records').then((m) => m.CertificatePage) },
  { path: 'verify', title: 'Check a certificate | HealthLink', loadComponent: () => import('./pages/records').then((m) => m.Verify) },
  { path: 'schedule', title: 'My Schedule | HealthLink', canActivate: [allow('doctor')], loadComponent: () => import('./pages/schedule').then((m) => m.Schedule) },
  { path: 'admin', title: 'Admin | HealthLink', canActivate: [allow('admin')], loadComponent: () => import('./pages/admin').then((m) => m.Admin) },
  { path: 'account/password', title: 'Change password | HealthLink', canActivate: [signedIn], loadComponent: () => import('./pages/password').then((m) => m.Password) },
  { path: '**', redirectTo: '' },
];
