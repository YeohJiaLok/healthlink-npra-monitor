import { afterNextRender, Component, computed, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { correctPortal, errorMessage } from '../core/api';
import { Auth, LOGIN } from '../core/auth';
import type { Role } from '../core/models';
import { Avatar, Icon, Logo, type IconName } from '../shared/ui';

const MIN_PASSWORD = 12;
type Field = 'name' | 'email' | 'password';

interface Copy { label: string; pitch: string; sub: string; heading: string; intro: string; cards: { title: string; text: string; icon: IconName; person?: boolean; photo?: string }[] }
const COPY: Record<Role, Copy> = {
  patient: {
    label: '', pitch: 'See a doctor without the waiting room.', sub: 'Chat or video call with a licensed doctor, 9am–10pm daily.',
    heading: 'Welcome back', intro: 'Sign in to book and manage your consultations.',
    cards: [{ title: 'Dr. Sarah Lim', text: 'General Practitioner', icon: 'chat', person: true, photo: 'sarah' }, { title: 'Dr. Aiman Rashid', text: 'Family Medicine', icon: 'video', person: true, photo: 'aiman' }],
  },
  doctor: {
    label: 'Doctor portal', pitch: 'Your consultations, all in one place.', sub: 'See who is next, read why they booked, and leave notes.',
    heading: 'Doctor sign in', intro: 'Use the account your administrator gave you.',
    cards: [{ title: 'My schedule', text: 'Chat and video bookings', icon: 'calendar' }, { title: 'Consultation notes', text: 'Shared with your patient', icon: 'stethoscope' }],
  },
  admin: {
    label: 'System administration', pitch: 'Keep the clinic running smoothly.', sub: 'Manage doctors, accounts and bookings.',
    heading: 'Admin sign in', intro: 'For authorised administrators only.',
    cards: [{ title: 'Doctors and users', text: 'Add, edit, deactivate', icon: 'users' }, { title: 'Activity log', text: 'Changes and sign-ins', icon: 'lock' }],
  },
};

@Component({
  selector: 'app-login',
  imports: [ReactiveFormsModule, RouterLink, Avatar, Icon, Logo],
  template: `<main class="auth" [class]="'portal-' + portal()">
    <aside class="auth-brand">
      <div class="auth-top"><app-logo />@if (copy().label) { <span class="portal-tag">{{ copy().label }}</span> }</div>
      <div class="auth-pitch"><h2>{{ copy().pitch }}</h2>
        <p>{{ copy().sub }}</p></div>
      <div class="auth-scene" aria-hidden="true">
        <svg class="glass-cross" viewBox="0 0 400 400">
          <defs>
            <linearGradient id="glass" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff" stop-opacity=".78" /><stop offset=".5" stop-color="#fff" stop-opacity=".2" /><stop offset="1" stop-color="#7cc4f2" stop-opacity=".34" /></linearGradient>
            <linearGradient id="edge" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff" /><stop offset=".55" stop-color="#fff" stop-opacity=".35" /><stop offset="1" stop-color="#fff" stop-opacity=".9" /></linearGradient>
          </defs>
          <path fill="url(#glass)" stroke="url(#edge)" stroke-width="2" d="M164 20h72a28 28 0 0 1 28 28v88h88a28 28 0 0 1 28 28v72a28 28 0 0 1-28 28h-88v88a28 28 0 0 1-28 28h-72a28 28 0 0 1-28-28v-88H48a28 28 0 0 1-28-28v-72a28 28 0 0 1 28-28h88V48a28 28 0 0 1 28-28z" />
        </svg>
        <svg class="pulse-line" viewBox="0 0 600 120" preserveAspectRatio="none"><path d="M0 60H240l12-20 14 40 18-68 22 98 17-64 12 14H600" /></svg>
        @for (c of copy().cards; track c.title; let i = $index) {
          <div class="float-card" [class]="i ? 'two' : 'one'">
            @if (c.person) { <app-avatar [name]="c.title" [photo]="c.photo ?? null" size="52" /> }
            <span><strong>{{ c.title }}</strong><small>{{ c.text }}</small></span><i><app-icon [name]="c.icon" size="18" /></i></div>
        }
      </div>
    </aside>
    <section class="auth-side"><div class="auth-form">
      <app-logo class="auth-mobile-logo" />
      <h1>{{ creating() ? 'Create your account' : copy().heading }}</h1>
      <p>{{ creating() ? 'Register as a patient to book a consultation.' : copy().intro }}</p>
      <form #formEl [formGroup]="form" (ngSubmit)="submit()" [class.shake]="shaking()" (animationend)="shaking.set(false)">
        @if (creating()) {
          <label class="field" for="name">Name</label>
          <input #first id="name" formControlName="name" autocomplete="name" aria-describedby="name-note" [attr.aria-invalid]="bad('name')" />
          <p class="note error" id="name-note">{{ bad('name') ? 'Enter your name.' : '' }}</p>
        }
        <label class="field" for="email">Email</label>
        <input #first id="email" type="email" formControlName="email" autocomplete="username" inputmode="email" placeholder="you@example.com" aria-describedby="email-note" [attr.aria-invalid]="bad('email')" />
        <p class="note error" id="email-note">{{ bad('email') ? 'Enter a valid email address, like you@example.com.' : '' }}</p>
        <label class="field" for="password">Password</label>
        <div class="password">
          <input #pass id="password" [type]="shown() ? 'text' : 'password'" formControlName="password" [autocomplete]="creating() ? 'new-password' : 'current-password'"
            aria-describedby="password-note" [attr.aria-invalid]="bad('password')" (keydown)="checkCaps($event)" (keyup)="checkCaps($event)" (blur)="caps.set(false)" />
          <button type="button" [attr.aria-label]="shown() ? 'Hide password' : 'Show password'" (click)="shown.set(!shown())">{{ shown() ? 'Hide' : 'Show' }}</button>
        </div>
        @if (creating()) { <div class="meter" [class.full]="missing() === 0" aria-hidden="true"><span [style.transform]="'scaleX(' + (min - missing()) / min + ')'"></span></div> }
        <p class="note" id="password-note" [class.error]="bad('password')" [class.ok]="creating() && missing() === 0">{{ passwordNote() }}</p>
        @if (error()) { <p class="alert" role="alert" animate.enter="rise">{{ error() }}@if (elsewhere(); as r) { <a [routerLink]="login[r]">Go there now</a> }</p> }
        <button class="primary wide" [disabled]="busy()">@if (busy()) { <span class="spinner" aria-hidden="true"></span> }{{ busy() ? (creating() ? 'Creating account…' : 'Signing in…') : creating() ? 'Create account' : 'Sign in' }}</button>
      </form>
      <p class="switch">
        @if (creating()) { Already registered? <a routerLink="/login">Sign in</a> }
        @else if (portal() === 'patient') { New to HealthLink? <a routerLink="/register">Create an account</a> }
        @else { Not staff? <a routerLink="/login">Patient sign in</a> }</p>
      <p class="secure"><app-icon name="lock" size="16" />Your information is secure and confidential.</p>
    </div></section>
  </main>`,
})
export class Login {
  private readonly auth = inject(Auth);
  // Both come from route data. The API checks the portal too.
  readonly portal = input<Role>('patient');
  readonly mode = input<'login' | 'register'>('login');
  readonly creating = computed(() => this.mode() === 'register');
  readonly copy = computed(() => COPY[this.portal()]);
  readonly login = LOGIN;
  readonly elsewhere = signal<Role | null>(null);
  readonly min = MIN_PASSWORD;
  readonly shown = signal(false);
  readonly caps = signal(false);
  readonly busy = signal(false);
  readonly shaking = signal(false);
  readonly submitted = signal(false);
  readonly error = signal('');
  readonly form = new FormGroup({
    name: new FormControl('', { nonNullable: true }),
    email: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.email] }),
    password: new FormControl('', { nonNullable: true, validators: Validators.required }),
  });
  private readonly typed = toSignal(this.form.controls.password.valueChanges, { initialValue: '' });
  readonly missing = computed(() => Math.max(0, MIN_PASSWORD - this.typed().length));
  private readonly first = viewChild.required<ElementRef<HTMLInputElement>>('first');
  private readonly pass = viewChild.required<ElementRef<HTMLInputElement>>('pass');
  private readonly formEl = viewChild.required<ElementRef<HTMLFormElement>>('formEl');

  constructor() {
    // Not on touch devices, where focusing would pop the keyboard over the page.
    afterNextRender(() => { if (matchMedia('(pointer: fine)').matches) this.first().nativeElement.focus({ preventScroll: true }); });
  }
  private invalid(name: Field) {
    const { value, invalid } = this.form.controls[name];
    if (this.creating() && name === 'name') return value.trim().length < 2;
    if (this.creating() && name === 'password') return value.length < MIN_PASSWORD;
    return invalid;
  }
  /** Errors wait until a field was edited and left, or the form was submitted. */
  bad(name: Field) {
    const c = this.form.controls[name];
    return (this.submitted() || (c.touched && c.dirty)) && this.invalid(name);
  }
  passwordNote() {
    if (this.caps()) return 'Caps Lock is on.';
    if (!this.creating()) return this.bad('password') ? 'Enter your password.' : '';
    const n = this.missing();
    if (n === MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters. A short phrase works well.`;
    return n ? `${n} more character${n === 1 ? '' : 's'} needed.` : 'Long enough.';
  }
  checkCaps(e: KeyboardEvent) { this.caps.set(e.getModifierState?.('CapsLock') ?? false); }

  async submit() {
    if (this.busy()) return;
    this.submitted.set(true);
    this.error.set('');
    this.elsewhere.set(null);
    const wrong = (this.creating() ? (['name', 'email', 'password'] as const) : (['email', 'password'] as const)).find((f) => this.invalid(f));
    if (wrong) return this.formEl().nativeElement.querySelector<HTMLInputElement>(`#${wrong}`)?.focus();
    this.busy.set(true);
    const { name, email, password } = this.form.getRawValue();
    try { await (this.creating() ? this.auth.register(name, email, password) : this.auth.login(email, password, this.portal())); }
    catch (err) {
      this.error.set(errorMessage(err));
      this.elsewhere.set(correctPortal(err));
      this.shaking.set(true);
      if (!this.creating()) this.pass().nativeElement.select();
    } finally { this.busy.set(false); }
  }
}
