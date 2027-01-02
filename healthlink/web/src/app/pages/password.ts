import { Component, computed, ElementRef, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { errorMessage } from '../core/api';
import { Auth } from '../core/auth';
import { Icon } from '../shared/ui';

const MIN = 12;

@Component({
  selector: 'app-password',
  imports: [ReactiveFormsModule, Icon],
  template: `<main class="page">
    <section class="hero"><span class="hero-icon"><app-icon name="lock" size="40" /></span><div><p class="eyebrow">Account security</p>
      <h1>{{ temporary() ? 'Choose your own password' : 'Change password' }}</h1>
      <p>{{ temporary() ? 'An administrator set your current password. Replace it to continue, so only you know it.' : 'This signs you out on every other device.' }}</p></div></section>
    <section class="panel wide-panel"><form #formEl class="password-form" [formGroup]="form" (ngSubmit)="submit()">
      <input class="sr" type="text" autocomplete="username" [value]="auth.user()?.email" readonly tabindex="-1" aria-hidden="true" />
      <label class="field" for="current">Current password</label>
      <div class="password"><input id="current" [type]="shown() ? 'text' : 'password'" formControlName="current" autocomplete="current-password" aria-describedby="current-note" [attr.aria-invalid]="submitted() && !form.value.current" />
        <button type="button" [attr.aria-label]="shown() ? 'Hide passwords' : 'Show passwords'" (click)="shown.set(!shown())">{{ shown() ? 'Hide' : 'Show' }}</button></div>
      <p class="note error" id="current-note">{{ submitted() && !form.value.current ? 'Enter your current password.' : '' }}</p>
      <label class="field" for="next">New password</label>
      <input id="next" [type]="shown() ? 'text' : 'password'" formControlName="next" autocomplete="new-password" maxlength="128" aria-describedby="next-note" [attr.aria-invalid]="submitted() && missing() > 0" />
      <div class="meter" [class.full]="missing() === 0" aria-hidden="true"><span [style.transform]="'scaleX(' + (min - missing()) / min + ')'"></span></div>
      <p class="note" id="next-note" [class.error]="submitted() && missing() > 0" [class.ok]="missing() === 0">{{ note() }}</p>
      @if (error()) { <p class="alert" role="alert" animate.enter="rise">{{ error() }}</p> }
      <div class="actions"><button class="primary" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save new password' }}</button></div>
    </form></section></main>`,
})
export class Password {
  readonly auth = inject(Auth);
  readonly min = MIN;
  readonly temporary = computed(() => !!this.auth.user()?.mustChange);
  readonly shown = signal(false);
  readonly busy = signal(false);
  readonly submitted = signal(false);
  readonly error = signal('');
  readonly form = new FormGroup({ current: new FormControl('', { nonNullable: true }), next: new FormControl('', { nonNullable: true }) });
  private readonly typed = toSignal(this.form.controls.next.valueChanges, { initialValue: '' });
  readonly missing = computed(() => Math.max(0, MIN - this.typed().length));
  readonly note = computed(() => {
    const n = this.missing();
    return n === MIN ? `Use at least ${MIN} characters. A short phrase works well.` : n ? `${n} more character${n === 1 ? '' : 's'} needed.` : 'Long enough.';
  });
  private readonly formEl = viewChild.required<ElementRef<HTMLFormElement>>('formEl');

  async submit() {
    if (this.busy()) return;
    this.submitted.set(true);
    this.error.set('');
    const { current, next } = this.form.getRawValue();
    const wrong = !current ? 'current' : next.length < MIN ? 'next' : null;
    if (wrong) return this.formEl().nativeElement.querySelector<HTMLInputElement>(`#${wrong}`)?.focus();
    this.busy.set(true);
    try { await this.auth.changePassword(current, next); }
    catch (err) { this.error.set(errorMessage(err)); } finally { this.busy.set(false); }
  }
}
