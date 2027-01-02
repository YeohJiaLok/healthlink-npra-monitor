import { Component, inject, resource, signal, viewChild } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Api, errorMessage } from '../core/api';
import { Auth } from '../core/auth';
import { hourLabel, whenLabel } from '../core/format';
import type { AdminUser, Consultation, Doctor, Role } from '../core/models';
import { STATES } from '../core/states';
import { Toasts } from '../shared/toasts';
import { Icon, Modal } from '../shared/ui';
import { ConsultationModal } from './consultation-modal';

type Tab = 'doctors' | 'users' | 'consultations' | 'audit';
type Editing = { kind: 'doctor'; item: Doctor | null } | { kind: 'user'; item: AdminUser | null };
const required = { nonNullable: true as const, validators: [Validators.required, Validators.minLength(2), Validators.maxLength(80)] };

@Component({
  selector: 'app-admin',
  imports: [ReactiveFormsModule, Icon, Modal, ConsultationModal],
  template: `<main class="page">
    <section class="hero"><span class="hero-icon"><app-icon name="users" size="40" /></span><div><p class="eyebrow">Administration</p><h1>Manage HealthLink</h1><p>Doctors, accounts, bookings and the activity log.</p></div></section>
    <section class="panel wide-panel">
      <div class="toolbar"><nav class="tabs" aria-label="Admin sections">
        @for (t of tabs; track t.id) { <button type="button" [attr.aria-current]="tab() === t.id ? 'page' : null" (click)="tab.set(t.id)">{{ t.label }}</button> }</nav>
        @if (tab() === 'doctors') { <button type="button" class="primary" (click)="editDoctor(null)"><app-icon name="plus" size="17" />Add doctor</button> }
        @if (tab() === 'users') { <button type="button" class="primary" (click)="editUser(null)"><app-icon name="plus" size="17" />Add user</button> }
      </div>
      @if (data.error()) { <p class="alert" role="alert">Could not load this list. <button type="button" class="link" (click)="data.reload()">Try again</button></p> }
      @else if (!data.hasValue() || data.isLoading()) { @for (i of [1, 2, 3, 4]; track i) { <div class="skeleton line"></div> } }
      @else { <div class="table-wrap" animate.enter="rise">
        @switch (tab()) {
          @case ('doctors') { <table><thead><tr><th>Name</th><th>Specialty</th><th>Location</th><th>Hours</th><th>Status</th><th><span class="sr">Actions</span></th></tr></thead><tbody>
            @for (d of data.value()!.doctors; track d.id) { <tr><td><strong>{{ d.name }}</strong></td><td>{{ d.specialty }}</td><td>{{ d.state ? d.area + ', ' + d.state : 'Not set' }}</td><td>{{ hour(d.startHour) }}–{{ hour(d.endHour) }}</td>
              <td><span class="badge" [class]="d.active ? 'completed' : 'cancelled'">{{ d.active ? 'Active' : 'Inactive' }}</span></td>
              <td class="row-actions"><button type="button" class="link" [attr.aria-label]="'Edit ' + d.name" (click)="editDoctor(d)">Edit</button></td></tr> }</tbody></table> }
          @case ('users') { <table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th><span class="sr">Actions</span></th></tr></thead><tbody>
            @for (u of data.value()!.users; track u.id) { <tr><td><strong>{{ u.name }}</strong></td><td>{{ u.email }}</td><td class="cap">{{ u.role }}</td>
              <td><span class="badge" [class]="u.active ? 'completed' : 'cancelled'">{{ u.active ? 'Active' : 'Inactive' }}</span></td>
              <td class="row-actions"><button type="button" class="link" [attr.aria-label]="'Edit ' + u.name" (click)="editUser(u)">Edit</button></td></tr> }</tbody></table> }
          @case ('consultations') { <table><thead><tr><th>Patient</th><th>Doctor</th><th>Type</th><th>Time</th><th>Status</th><th><span class="sr">Actions</span></th></tr></thead><tbody>
            @for (c of data.value()!.consultations; track c.id) { <tr><td><strong>{{ c.patientName }}</strong></td><td>{{ c.doctorName }}</td><td class="cap">{{ c.type }}</td><td>{{ when(c.scheduledAt) }}</td>
              <td><span class="badge" [class]="c.status.toLowerCase()">{{ c.status }}</span></td>
              <td class="row-actions"><button type="button" class="link" [attr.aria-label]="'View consultation for ' + c.patientName" (click)="viewing.set(c)">View</button></td></tr> }</tbody></table> }
          @case ('audit') { <table><thead><tr><th>Time</th><th>User</th><th>Action</th><th>Record</th><th>IP</th></tr></thead><tbody>
            @for (a of data.value()!.audit; track a.id) { <tr><td>{{ when(a.at) }}</td><td>{{ a.userName ?? 'Not signed in' }}</td><td>{{ a.action.replace('_', ' ') }}</td><td>{{ a.entity }}{{ a.entityId ? ' #' + a.entityId : '' }}</td><td>{{ a.ip }}</td></tr> }</tbody></table> }
        }</div> }
    </section></main>
  @if (editing(); as e) {
    <app-modal [heading]="(e.item ? 'Edit ' : 'Add ') + e.kind" (closed)="editing.set(null)">
      @if (e.kind === 'doctor') { <form [formGroup]="doctorForm" (ngSubmit)="saveDoctor()">
        <label class="field">Name<input formControlName="name" /></label><label class="field">Specialty<input formControlName="specialty" /></label><div class="pair"><label class="field">State<select formControlName="state"><option value="">Choose…</option>@for (s of states; track s.name) { <option [value]="s.name">{{ s.name }}</option> }</select></label>
          <label class="field">City or area<input formControlName="area" /></label></div>
        <label class="field">Medical registration no.<input formControlName="registrationNo" maxlength="40" /><small>Needed to issue medical certificates.</small></label>
        <div class="pair"><label class="field">Opens (hour, 0–24)<input type="number" min="0" max="24" formControlName="startHour" /></label><label class="field">Closes (hour, 0–24)<input type="number" min="0" max="24" formControlName="endHour" /></label></div>
        <label class="check"><input type="checkbox" formControlName="active" />Taking bookings</label>
        <div class="actions"><button class="primary" [disabled]="busy() || doctorForm.invalid">Save doctor</button></div></form> }
      @else { <form [formGroup]="userForm" (ngSubmit)="saveUser()">
        <label class="field">Name<input formControlName="name" autocomplete="off" /></label>
        <label class="field">Email<input type="email" formControlName="email" autocomplete="off" /></label>
        @if (e.item?.id !== auth.user()?.id) { <label class="field">{{ e.item ? 'New temporary password (leave blank to keep)' : 'Temporary password' }}<input type="password" formControlName="password" autocomplete="new-password" /><small>At least 12 characters. They must replace it when they next sign in.</small></label> }
        <div class="pair"><label class="field">Role<select formControlName="role"><option value="patient">Patient</option><option value="doctor">Doctor</option><option value="admin">Admin</option></select></label>
          @if (userForm.controls.role.value === 'doctor') { <label class="field">Doctor profile<select formControlName="doctorId"><option [ngValue]="null">Choose…</option>@for (d of data.value()?.doctors; track d.id) { <option [ngValue]="d.id">{{ d.name }}</option> }</select></label> }</div>
        <label class="check"><input type="checkbox" formControlName="active" />Can sign in</label>
        <div class="actions"><button class="primary" [disabled]="busy() || userForm.invalid">Save user</button></div></form> }
      @if (e.item?.active && !(e.kind === 'user' && e.item?.id === auth.user()?.id)) {
        <div class="actions split">@if (confirming()) { <span class="grow">Deactivate {{ e.item!.name }}?</span><button type="button" class="ghost" (click)="confirming.set(false)">Keep</button><button type="button" class="danger" [disabled]="busy()" (click)="deactivate(e)">Yes, deactivate</button> }
          @else { <button type="button" class="link danger-text" (click)="confirming.set(true)">Deactivate</button> }</div> }
      @if (error()) { <p class="alert" role="alert">{{ error() }}</p> }
    </app-modal> }
  @if (viewing(); as c) { <app-consultation-modal [item]="c" role="admin" (closed)="viewing.set(null)" (changed)="done($event)" /> }`,
})
export class Admin {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  readonly auth = inject(Auth);
  private readonly modal = viewChild(Modal);
  readonly tabs: { id: Tab; label: string }[] = [
    { id: 'doctors', label: 'Doctors' }, { id: 'users', label: 'Users' }, { id: 'consultations', label: 'Consultations' }, { id: 'audit', label: 'Activity log' }];
  readonly states = [...STATES].sort((a, b) => a.name.localeCompare(b.name));
  readonly tab = signal<Tab>('doctors');
  readonly data = resource({ params: () => this.tab(), loader: async ({ params }) => ({
    doctors: params === 'doctors' || params === 'users' ? await this.api.doctors() : [],
    users: params === 'users' ? await this.api.users() : [],
    consultations: params === 'consultations' ? await this.api.consultations() : [],
    audit: params === 'audit' ? await this.api.audit() : [],
  }) });
  readonly editing = signal<Editing | null>(null);
  readonly viewing = signal<Consultation | null>(null);
  readonly confirming = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly hour = hourLabel;
  readonly when = whenLabel;

  private hourControl = (v: number) => new FormControl(v, { nonNullable: true, validators: [Validators.required, Validators.min(0), Validators.max(24)] });
  readonly doctorForm = new FormGroup({
    name: new FormControl('', required), specialty: new FormControl('', required), registrationNo: new FormControl('', { nonNullable: true }),
    state: new FormControl('', { nonNullable: true, validators: Validators.required }), area: new FormControl('', required),
    startHour: this.hourControl(9), endHour: this.hourControl(22), active: new FormControl(true, { nonNullable: true }),
  });
  readonly userForm = new FormGroup({
    name: new FormControl('', required), email: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.email] }),
    password: new FormControl('', { nonNullable: true, validators: Validators.minLength(12) }),
    role: new FormControl<Role>('patient', { nonNullable: true }), doctorId: new FormControl<number | null>(null),
    active: new FormControl(true, { nonNullable: true }),
  });

  private open(e: Editing) { this.error.set(''); this.confirming.set(false); this.editing.set(e); }
  editDoctor(d: Doctor | null) {
    this.doctorForm.reset(d ? { name: d.name, specialty: d.specialty, registrationNo: d.registrationNo, state: d.state, area: d.area, startHour: d.startHour, endHour: d.endHour, active: d.active } : undefined);
    this.open({ kind: 'doctor', item: d });
  }
  editUser(u: AdminUser | null) {
    this.userForm.reset(u ? { name: u.name, email: u.email, role: u.role, doctorId: u.doctorId, active: u.active } : undefined);
    if (u) this.userForm.controls.email.disable(); else this.userForm.controls.email.enable();
    this.open({ kind: 'user', item: u });
  }
  saveDoctor() { void this.run(() => this.api.saveDoctor(this.editing()?.item?.id ?? null, this.doctorForm.getRawValue()), 'Doctor saved.'); }
  saveUser() {
    const id = this.editing()?.item?.id ?? null, { email, password, ...v } = this.userForm.getRawValue();
    const body = { ...v, doctorId: v.role === 'doctor' ? v.doctorId : null, ...(password || !id ? { password } : {}), ...(id ? {} : { email }) };
    void this.run(() => this.api.saveUser(id, body), 'User saved.');
  }
  deactivate(e: Editing) { void this.run(() => e.kind === 'doctor' ? this.api.removeDoctor(e.item!.id) : this.api.removeUser(e.item!.id), `${e.item!.name} deactivated.`); }
  done(message: string) { this.toasts.show(message); this.data.reload(); }
  private async run(work: () => Promise<unknown>, message: string) {
    this.busy.set(true);
    this.error.set('');
    try { await work(); this.modal()?.close(); this.done(message); }
    catch (err) { this.error.set(errorMessage(err)); } finally { this.busy.set(false); }
  }
}
