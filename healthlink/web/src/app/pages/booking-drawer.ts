import { afterNextRender, Component, ElementRef, inject, input, linkedSignal, output, resource, signal, viewChild } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { Api, errorCode, errorMessage } from '../core/api';
import { hourLabel } from '../core/format';
import type { Consultation, Doctor } from '../core/models';
import { bookingForm, BookingFields } from '../shared/booking-fields';
import { Avatar, Icon } from '../shared/ui';

@Component({
  selector: 'app-booking-drawer',
  imports: [ReactiveFormsModule, BookingFields, Avatar, Icon],
  template: `
    <header><div><h2 id="drawer-title">Book Consultation</h2><p>Schedule a consultation with {{ doctor().name }}</p></div>
      <button #close type="button" class="icon-button" aria-label="Close booking form" (click)="closed.emit()"><app-icon name="close" /></button></header>
    <div class="who"><app-avatar [name]="doctor().name" [photo]="doctor().photo" [size]="88" />
      <div><h3>{{ doctor().name }}</h3><p class="spec"><app-icon name="stethoscope" size="18" />{{ doctor().specialty }}</p>
        @if (doctor().state) { <p class="spec"><app-icon name="pin" size="18" />{{ doctor().area }}, {{ doctor().state }}</p> }
        <p class="avail" [class.off]="!doctor().availableNow">{{ doctor().availableNow ? 'Available now' : 'Next available from ' + hour(doctor().startHour) }}</p></div></div>
    <form [formGroup]="form()" (ngSubmit)="submit()">
      <app-booking-fields [form]="form()" [slots]="slots.hasValue() ? slots.value() : []" [loading]="slots.isLoading()" />
      @if (error() || slots.error()) { <p class="alert" role="alert">{{ error() || 'Could not load available times. Close this form and try again.' }}</p> }
      <button class="primary wide" [disabled]="busy()"><app-icon name="calendar" />{{ busy() ? 'Booking…' : 'Confirm Booking' }}</button>
      <p class="secure"><app-icon name="lock" size="16" />Your information is secure and confidential.</p>
    </form>`,
  host: { class: 'drawer', role: 'dialog', 'aria-labelledby': 'drawer-title', '(document:keydown.escape)': 'closed.emit()' },
})
export class BookingDrawer {
  private readonly api = inject(Api);
  readonly doctor = input.required<Doctor>();
  readonly booked = output<Consultation>();
  readonly closed = output<void>();
  readonly hour = hourLabel;
  readonly busy = signal(false);
  readonly error = linkedSignal({ source: () => this.doctor().id, computation: () => '' });
  /** Switching doctor starts a clean form, so a time from one doctor never carries to another. */
  readonly form = linkedSignal({ source: () => this.doctor().id, computation: () => bookingForm() });
  readonly slots = resource({ params: () => this.doctor().id, loader: ({ params }) => this.api.slots(params) });
  private readonly close = viewChild.required<ElementRef<HTMLButtonElement>>('close');
  constructor() { afterNextRender(() => this.close().nativeElement.focus({ preventScroll: true })); }

  async submit() {
    const form = this.form();
    form.markAllAsTouched();
    if (form.invalid || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      this.booked.emit(await this.api.book(this.doctor().id, form.getRawValue()));
    } catch (err) {
      this.error.set(errorMessage(err));
      if (['slot_taken', 'invalid_slot'].includes(errorCode(err) ?? '')) {
        form.controls.scheduledAt.setValue('');
        this.slots.reload();
      }
    } finally { this.busy.set(false); }
  }
}
