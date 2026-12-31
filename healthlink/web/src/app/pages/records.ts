import { Component, computed, effect, inject, input, resource, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api, errorMessage } from '../core/api';
import { clinicDate, periodLabel, whenLabel } from '../core/format';
import type { Consultation } from '../core/models';
import { Toasts } from '../shared/toasts';
import { Icon } from '../shared/ui';
import { ConsultationModal } from './consultation-modal';

const TABS = [{ id: 'visits', label: 'Visit summaries' }, { id: 'certificates', label: 'Medical certificates' }, { id: 'profile', label: 'Health profile' }] as const;
const text = (max: number, pattern?: RegExp) => new FormControl('', { nonNullable: true, validators: [Validators.maxLength(max), ...(pattern ? [Validators.pattern(pattern)] : [])] });

@Component({
  selector: 'app-records',
  imports: [ReactiveFormsModule, RouterLink, Icon, ConsultationModal],
  template: `<main class="page">
    <section class="hero"><span class="hero-icon"><app-icon name="file" size="40" /></span><div><p class="eyebrow">Patient record</p><h1>My Records</h1><p>Your visits, medical certificates and health profile. Only you and your doctors can see them.</p></div></section>
    <section class="panel narrow">
      <div class="toolbar"><nav class="tabs" aria-label="Record sections">
        @for (t of tabs; track t.id) { <a routerLink="/records" [queryParams]="{ tab: t.id }" [attr.aria-current]="active() === t.id ? 'page' : null">{{ t.label }}</a> }</nav></div>
      @if (data.error()) { <p class="alert" role="alert">Could not load your records. <button type="button" class="link" (click)="data.reload()">Try again</button></p> }
      @else if (!data.hasValue()) { @for (i of [1, 2, 3]; track i) { <div class="skeleton visit"></div> } }
      @else { @switch (active()) {
        @case ('visits') { <ul class="visits">
          @for (c of visits(); track c.id; let i = $index) {
            <li [style.--i]="i" animate.enter="rise"><button type="button" class="visit" (click)="viewing.set(c)">
              <span class="bubble done"><app-icon [name]="c.type" size="22" /></span>
              <span class="info"><strong>{{ c.doctorName }}</strong><span>{{ c.specialty }}</span><span class="clip">{{ c.notes }}</span><span class="when"><app-icon name="calendar" size="16" />{{ when(c.scheduledAt) }}</span></span>
              <span class="badge completed">Completed</span><app-icon name="right" size="16" /></button></li>
          } @empty { <li class="empty">No completed visits yet. After a consultation, your doctor's notes appear here.</li> }</ul> }
        @case ('certificates') { <ul class="visits">
          @for (m of data.value()!.certificates; track m.id; let i = $index) {
            <li [style.--i]="i" animate.enter="rise"><a class="visit" [routerLink]="['/records/certificate', m.id]">
              <span class="bubble" [class.done]="!m.revokedAt"><app-icon name="file" size="22" /></span>
              <span class="info"><strong>{{ period(m.startDate, m.days) }}</strong><span>{{ m.days }} {{ m.days === 1 ? 'day' : 'days' }}, issued by {{ m.doctorName }}</span><span>{{ m.serial }}</span></span>
              <span class="badge" [class]="m.revokedAt ? 'cancelled' : 'completed'">{{ m.revokedAt ? 'Revoked' : 'Valid' }}</span><app-icon name="right" size="16" /></a></li>
          } @empty { <li class="empty">No medical certificates yet. Your doctor can issue one after a consultation.</li> }</ul> }
        @case ('profile') { <form class="profile" [formGroup]="form" (ngSubmit)="save()" animate.enter="rise">
          <p>Your doctor sees this before your consultation. Every field is optional.</p>
          <div class="pair"><label class="field">Date of birth<input type="date" formControlName="dateOfBirth" [max]="today" /></label>
            <label class="field">IC or passport number<input formControlName="idNumber" autocomplete="off" /><small [class.error]="form.controls.idNumber.invalid">{{ form.controls.idNumber.invalid ? 'Use 5 to 20 letters, numbers or dashes.' : 'Printed on medical certificates.' }}</small></label></div>
          <div class="pair"><label class="field">Phone<input type="tel" formControlName="phone" autocomplete="tel" />@if (form.controls.phone.invalid) { <small class="error">Enter a valid phone number.</small> }</label>
            <label class="field">Blood type<select formControlName="bloodType"><option value="">Not sure</option>@for (b of bloodTypes; track b) { <option>{{ b }}</option> }</select></label></div>
          <label class="field">Allergies<textarea rows="2" formControlName="allergies" maxlength="500" placeholder="Medicines, food, anything else"></textarea></label>
          <label class="field">Ongoing conditions and medicines<textarea rows="3" formControlName="conditions" maxlength="500"></textarea></label>
          @if (error()) { <p class="alert" role="alert">{{ error() }}</p> }
          <div class="actions"><button class="primary" [disabled]="busy() || form.invalid">{{ busy() ? 'Saving…' : 'Save profile' }}</button></div></form> }
      } }
    </section></main>
    @if (viewing(); as c) { <app-consultation-modal [item]="c" role="patient" (closed)="viewing.set(null)" /> }`,
})
export class Records {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  readonly tab = input<string>(); // from ?tab=
  readonly tabs = TABS;
  readonly active = computed(() => TABS.find((t) => t.id === this.tab())?.id ?? 'visits');
  readonly bloodTypes = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
  readonly today = clinicDate(new Date().toISOString());
  readonly data = resource({ loader: async () => {
    const [consultations, certificates, profile] = await Promise.all([this.api.consultations(), this.api.certificates(), this.api.profile()]);
    return { consultations, certificates, profile };
  } });
  readonly visits = computed(() => this.data.value()?.consultations.filter((c) => c.status === 'Completed') ?? []);
  readonly viewing = signal<Consultation | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly when = whenLabel;
  readonly period = periodLabel;
  readonly form = new FormGroup({
    dateOfBirth: text(10), idNumber: text(20, /^[A-Za-z0-9-]{5,20}$/), phone: text(20, /^\+?[0-9 -]{7,20}$/), bloodType: text(3), allergies: text(500), conditions: text(500),
  });
  constructor() { effect(() => { const p = this.data.hasValue() ? this.data.value().profile : null; if (p) this.form.reset(p); }); }
  async save() {
    if (this.busy() || this.form.invalid) return;
    this.busy.set(true);
    this.error.set('');
    try { await this.api.saveProfile(this.form.getRawValue()); this.toasts.show('Health profile saved.'); }
    catch (err) { this.error.set(errorMessage(err)); } finally { this.busy.set(false); }
  }
}

@Component({
  selector: 'app-certificate',
  imports: [RouterLink],
  template: `<main class="page certificate-page">
    <div class="certificate-bar"><a class="ghost" routerLink="/records" [queryParams]="{ tab: 'certificates' }">Back to my records</a>
      @if (mc.hasValue() && !mc.value().revokedAt) { <button type="button" class="primary" (click)="print()">Print or save as PDF</button> }</div>
    @if (mc.error()) { <p class="alert" role="alert">This certificate could not be found.</p> }
    @else if (!mc.hasValue()) { <div class="skeleton paper-loading"></div> }
    @else { @let m = mc.value();
      <article class="paper" animate.enter="rise">
        @if (m.revokedAt || m.sample) { <span class="stamp" [class.bad]="m.revokedAt">{{ m.revokedAt ? 'Revoked' : 'Sample' }}</span> }
        <header><div class="logo"><img src="favicon.svg" alt="" width="38" height="34" /><span>HealthLink</span></div><div><small>Serial no.</small><strong>{{ m.serial }}</strong></div></header>
        <h1>Medical Certificate</h1>
        <p>This is to certify that</p>
        <p class="big">{{ m.patientName }}</p>
        @if (m.idNumber) { <p>IC / passport no. {{ m.idNumber }}</p> }
        <p>was seen by teleconsultation on {{ date(m.visitAt) }} and is unfit for work or school for</p>
        <p class="big">{{ m.days }} {{ m.days === 1 ? 'day' : 'days' }}</p>
        <p>{{ period(m.startDate, m.days) }}</p>
        <footer><div><strong>{{ m.doctorName }}</strong><small>Registration no. {{ m.registrationNo }}</small><small>Issued {{ date(m.issuedAt) }}</small></div>
          <div><small>Check this certificate at</small><strong>{{ verifyAddress }}</strong><small>Code {{ code() }}</small></div></footer>
        @if (m.sample) { <p class="sample-note">Demo data for a fictional clinic. Not a valid medical certificate.</p> }
      </article> }
  </main>`,
})
export class CertificatePage {
  private readonly api = inject(Api);
  readonly id = input.required<string>();
  readonly mc = resource({ params: () => this.id(), loader: ({ params }) => this.api.certificate(Number(params)) });
  readonly code = computed(() => (this.mc.hasValue() ? this.mc.value().code.replace(/(.{4})(?=.)/g, '$1-') : ''));
  readonly verifyAddress = `${location.host}/verify`;
  readonly period = periodLabel;
  readonly date = (iso: string) => periodLabel(clinicDate(iso), 1);
  print() { window.print(); }
}

/** Public page for employers and schools. */
@Component({
  selector: 'app-verify',
  imports: [ReactiveFormsModule],
  template: `<main class="verify"><section>
    <div class="logo"><img src="favicon.svg" alt="" width="38" height="34" /><span>HealthLink</span></div>
    <h1>Check a medical certificate</h1><p>Enter the code printed at the bottom of the certificate.</p>
    <form (submit)="$event.preventDefault(); check()"><label class="field">Certificate code<input [formControl]="code" placeholder="XXXX-XXXX-XXXX-XXXX" autocomplete="off" spellcheck="false" maxlength="40" /></label>
      <button class="primary wide" [disabled]="busy() || code.invalid">{{ busy() ? 'Checking…' : 'Check certificate' }}</button></form>
    <div aria-live="polite">
      @if (error()) { <p class="alert">{{ error() }}</p> }
      @if (result(); as r) { <div class="verdict" [class.bad]="!r.valid" animate.enter="rise"><h2>{{ r.valid ? (r.sample ? 'Matches our records (demo)' : 'Valid certificate') : 'This certificate was revoked' }}</h2>
        <dl class="details"><dt>Serial no.</dt><dd>{{ r.serial }}</dd><dt>Patient</dt><dd>{{ r.patientName }}</dd><dt>Period</dt><dd>{{ period(r.startDate, r.days) }}</dd><dt>Doctor</dt><dd>{{ r.doctorName }}</dd></dl>
        <p>Compare these with the certificate you were given. The name is partly hidden for privacy.</p></div> }</div>
  </section></main>`,
})
export class Verify {
  private readonly api = inject(Api);
  readonly code = new FormControl('', { nonNullable: true, validators: Validators.required });
  readonly busy = signal(false);
  readonly error = signal('');
  readonly result = signal<Awaited<ReturnType<Api['verify']>> | null>(null);
  readonly period = periodLabel;
  async check() {
    if (this.busy() || this.code.invalid) return;
    this.busy.set(true);
    this.error.set('');
    this.result.set(null);
    try { this.result.set(await this.api.verify(this.code.value.replace(/[^0-9a-f]/gi, '') || '0')); }
    catch (err) { const m = errorMessage(err); this.error.set(m === 'Certificate not found.' ? 'No certificate matches this code. Check it and try again.' : m); }
    finally { this.busy.set(false); }
  }
}
