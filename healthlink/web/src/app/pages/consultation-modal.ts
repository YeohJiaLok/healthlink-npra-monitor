import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, output, resource, signal, viewChild } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api, errorMessage } from '../core/api';
import { clinicDate, periodLabel, whenLabel } from '../core/format';
import type { Consultation, Role } from '../core/models';
import { bookingForm, BookingFields, type BookingForm } from '../shared/booking-fields';
import { Modal } from '../shared/ui';

@Component({
  selector: 'app-consultation-modal',
  imports: [NgTemplateOutlet, ReactiveFormsModule, RouterLink, BookingFields, Modal],
  template: `<app-modal [heading]="form() ? 'Change consultation' : 'Consultation details'" (closed)="closed.emit()">
    @let c = item();
    @if (form(); as f) {
      <form [formGroup]="f" (ngSubmit)="save(f)"><app-booking-fields [form]="f" [slots]="slots()" [loading]="busy()" />
        <div class="actions"><button type="button" class="ghost" (click)="form.set(null)">Back</button><button class="primary" [disabled]="busy()">Save changes</button></div></form>
    } @else {
      <dl class="details">
        @if (role() !== 'patient') { <dt>Patient</dt><dd>{{ c.patientName }}</dd> }
        <dt>Doctor</dt><dd>{{ c.doctorName }}, {{ c.specialty }}</dd>
        <dt>Type</dt><dd>{{ c.type === 'chat' ? 'Chat' : 'Video call' }}</dd>
        <dt>Time</dt><dd>{{ when(c.scheduledAt) }}</dd>
        <dt>Status</dt><dd><span class="badge" [class]="c.status.toLowerCase()">{{ c.status }}</span></dd>
        @if (c.reason) { <dt>Reason</dt><dd class="pre">{{ c.reason }}</dd> }
        @if (c.notes) { <dt>Doctor's notes</dt><dd class="pre">{{ c.notes }}</dd> }
      </dl>
      @if (canComplete()) {
        <form (submit)="$event.preventDefault(); complete()"><label class="field">Notes for the patient
          <textarea [formControl]="notes" rows="4" maxlength="2000"></textarea></label>
          <label class="check"><input type="checkbox" [checked]="withMc()" (change)="withMc.set(!withMc())" />Issue a medical certificate</label>
          @if (withMc()) { <ng-container [ngTemplateOutlet]="mcFields" /> }
          <div class="actions"><button class="primary" [disabled]="busy() || notes.invalid || (withMc() && days.invalid)">Mark as completed</button></div></form>
      } @else if (role() === 'doctor' && c.status === 'Scheduled') {
        <p class="hint">You can add notes and complete this once its start time has passed.</p>
      }
      @if (role() === 'doctor') {
        @if (patient.hasValue()) { @let p = patient.value(); <section class="chart"><h3>Health profile</h3><dl class="details">
          <dt>Allergies</dt><dd class="pre">{{ p.allergies || 'None recorded' }}</dd><dt>Conditions</dt><dd class="pre">{{ p.conditions || 'None recorded' }}</dd>
          <dt>Blood type</dt><dd>{{ p.bloodType || 'Not recorded' }}</dd><dt>Date of birth</dt><dd>{{ p.dateOfBirth ? period(p.dateOfBirth, 1) : 'Not recorded' }}</dd></dl></section> }
        @if (c.status === 'Completed' && certificates.hasValue()) { <section class="chart"><h3>Medical certificate</h3>
          @if (current(); as m) { <p>{{ m.serial }}: {{ period(m.startDate, m.days) }}</p>
            @if (confirming()) { <label class="field">Reason for revoking<input [formControl]="reason" maxlength="200" /></label>
              <div class="actions"><button type="button" class="ghost" (click)="confirming.set(false)">Keep it</button><button type="button" class="danger" [disabled]="busy() || reason.invalid" (click)="revoke(m.id)">Revoke certificate</button></div> }
            @else { <div class="actions"><button type="button" class="ghost" (click)="confirming.set(true)">Revoke</button></div> } }
          @else { <form (submit)="$event.preventDefault(); issue()"><ng-container [ngTemplateOutlet]="mcFields" />
            <div class="actions"><button class="primary" [disabled]="busy() || days.invalid">Issue certificate</button></div></form> }</section> }
      }
      @if (role() === 'patient' && c.status === 'Completed' && current(); as m) { <div class="actions"><a class="primary" [routerLink]="['/records/certificate', m.id]">View medical certificate</a></div> }
      @if (canChange()) {
        <div class="actions">
          @if (confirming()) {
            <span class="grow">Cancel this consultation?</span>
            <button type="button" class="ghost" (click)="confirming.set(false)">Keep it</button>
            <button type="button" class="danger" [disabled]="busy()" (click)="cancel()">Yes, cancel</button>
          } @else {
            <button type="button" class="ghost" (click)="confirming.set(true)">Cancel consultation</button>
            @if (role() === 'patient') { <button type="button" class="primary" (click)="edit()">Change</button> }
          }
        </div>
      }
    }
    @if (error()) { <p class="alert" role="alert">{{ error() }}</p> }
    <ng-template #mcFields><div class="pair"><label class="field">Starts<select [formControl]="start">
        <option value="0">{{ period(day(0), 1) }} (visit day)</option><option value="1">{{ period(day(1), 1) }}</option></select></label>
      <label class="field">Days (1 to 14)<input type="number" min="1" max="14" [formControl]="days" /></label></div></ng-template>
  </app-modal>`,
})
export class ConsultationModal {
  private readonly api = inject(Api);
  private readonly modal = viewChild.required(Modal);
  readonly item = input.required<Consultation>();
  readonly role = input.required<Role>();
  readonly closed = output<void>();
  readonly changed = output<string>();
  readonly when = whenLabel;
  readonly form = signal<BookingForm | null>(null);
  readonly slots = signal<string[]>([]);
  readonly busy = signal(false);
  readonly confirming = signal(false);
  readonly error = signal('');
  readonly notes = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(/\S/)] });
  readonly period = periodLabel;
  readonly withMc = signal(false);
  readonly start = new FormControl('0', { nonNullable: true });
  readonly days = new FormControl(1, { nonNullable: true, validators: [Validators.required, Validators.min(1), Validators.max(14), Validators.pattern(/^\d+$/)] });
  readonly reason = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(/\S.*\S.*\S/)] });
  readonly patient = resource({ params: () => (this.role() === 'doctor' ? this.item().id : undefined), loader: ({ params }) => this.api.patientOf(params) });
  readonly certificates = resource({ params: () => (this.role() !== 'admin' && this.item().status === 'Completed' ? this.item().id : undefined), loader: () => this.api.certificates() });
  readonly current = computed(() => (this.certificates.hasValue() ? this.certificates.value().find((m) => m.consultationId === this.item().id && !m.revokedAt) : undefined));
  day(plus: number) { return clinicDate(this.item().scheduledAt, plus); }
  private certificate() { return { startDate: this.day(Number(this.start.value)), days: this.days.value }; }
  issue() { if (this.days.valid) void this.run(() => this.api.issueCertificate(this.item().id, this.certificate()), 'Medical certificate issued.'); }
  revoke(id: number) { void this.run(() => this.api.revokeCertificate(id, this.reason.value), 'Medical certificate revoked.'); }
  private readonly started = computed(() => new Date(this.item().scheduledAt) <= new Date());
  readonly canComplete = computed(() => this.role() === 'doctor' && this.item().status === 'Scheduled' && this.started());
  readonly canChange = computed(() => this.item().status === 'Scheduled' && (this.role() === 'admin' || (this.role() === 'patient' && !this.started())));

  private async run(work: () => Promise<unknown>, message?: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      await work();
      if (message) { this.changed.emit(message); this.modal().close(); }
    } catch (err) { this.error.set(errorMessage(err)); } finally { this.busy.set(false); }
  }
  edit() {
    const c = this.item();
    this.slots.set([c.scheduledAt]);
    this.form.set(bookingForm({ type: c.type, scheduledAt: c.scheduledAt, reason: c.reason ?? '' }));
    void this.run(async () => this.slots.set([...new Set([c.scheduledAt, ...(await this.api.slots(c.doctorId))])].sort()));
  }
  save(f: BookingForm) {
    f.markAllAsTouched();
    if (f.valid) void this.run(() => this.api.reschedule(this.item().id, f.getRawValue()), 'Consultation updated.');
  }
  cancel() { void this.run(() => this.api.cancel(this.item().id), 'Consultation cancelled.'); }
  complete() { if (this.notes.valid) void this.run(() => this.api.complete(this.item().id, this.notes.value, this.withMc() ? this.certificate() : undefined), this.withMc() ? 'Consultation completed and certificate issued.' : 'Consultation completed.'); }
}
