import { Component, computed, input } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { map, startWith, switchMap } from 'rxjs';
import { groupSlots } from '../core/format';
import type { BookingInput, ConsultationType } from '../core/models';
import { Icon } from './ui';

export type BookingForm = FormGroup<{ type: FormControl<ConsultationType>; scheduledAt: FormControl<string>; reason: FormControl<string> }>;
const notBlank = Validators.pattern(/\S[\s\S]{3,}\S/);

export const bookingForm = (v?: Partial<BookingInput>): BookingForm => new FormGroup({
  type: new FormControl<ConsultationType>(v?.type ?? 'chat', { nonNullable: true }),
  scheduledAt: new FormControl(v?.scheduledAt ?? '', { nonNullable: true, validators: Validators.required }),
  reason: new FormControl(v?.reason ?? '', { nonNullable: true, validators: [Validators.required, notBlank, Validators.maxLength(500)] }),
});

@Component({
  selector: 'app-booking-fields',
  imports: [ReactiveFormsModule, Icon],
  template: `<div [formGroup]="form()">
    <fieldset>
      <legend class="step"><b>1</b>Consultation Type</legend>
      <div class="types">
        @for (t of types; track t.value) {
          <label class="type" [class.on]="form().controls.type.value === t.value">
            <input type="radio" formControlName="type" [value]="t.value" />
            <span class="bubble"><app-icon [name]="t.value" size="22" /></span>
            <span class="tick"><app-icon name="check" size="12" /></span>
            <strong>{{ t.title }}</strong><small>{{ t.text }}<br />{{ t.more }}</small>
          </label>
        }
      </div>
    </fieldset>
    <label class="step" for="when"><b>2</b>Preferred Time</label>
    <div class="select"><app-icon name="calendar" />
      <select id="when" formControlName="scheduledAt" aria-describedby="when-hint" [attr.aria-invalid]="bad('scheduledAt')">
        <option value="" disabled>{{ loading() ? 'Loading times…' : groups().length ? 'Select a time' : 'No times available' }}</option>
        @for (g of groups(); track g.day) {
          <optgroup [label]="g.day">@for (s of g.slots; track s.value) { <option [value]="s.value">{{ s.label }}</option> }</optgroup>
        }
      </select><app-icon name="down" size="16" /></div>
    <p class="hint" id="when-hint" [class.error]="bad('scheduledAt')"><app-icon name="info" size="16" />Please select a time within the doctor's available hours.</p>
    <label class="step" for="reason"><b>3</b>Reason for Visit</label>
    <textarea id="reason" formControlName="reason" rows="4" maxlength="500" placeholder="Fever and sore throat for 2 days..."
      aria-describedby="reason-hint" [attr.aria-invalid]="bad('reason')"></textarea>
    <p class="count"><span id="reason-hint" class="error">{{ bad('reason') ? 'Please describe your reason in at least 5 characters.' : '' }}</span>
      {{ value()?.reason?.length ?? 0 }}/500</p>
  </div>`,
})
export class BookingFields {
  readonly form = input.required<BookingForm>();
  readonly slots = input.required<string[]>();
  readonly loading = input(false);
  readonly groups = computed(() => groupSlots(this.slots()));
  /** Value and touched changes are not signals; this makes the counter, cards and errors re-render. */
  readonly value = toSignal(toObservable(this.form).pipe(switchMap((f) => f.events.pipe(startWith(null), map(() => ({ ...f.value }))))));
  readonly types = [
    { value: 'chat', title: 'Chat', text: 'Text-based consultation', more: '(usually faster)' },
    { value: 'video', title: 'Video Call', text: 'Face-to-face consultation', more: '(via video)' },
  ] as const;
  bad(name: 'scheduledAt' | 'reason') { const c = this.form().controls[name]; return c.touched && c.invalid; }
}
