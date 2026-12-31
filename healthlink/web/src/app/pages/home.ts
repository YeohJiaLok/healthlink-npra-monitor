import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { hourLabel, whenLabel } from '../core/format';
import type { Consultation, Doctor } from '../core/models';
import { REGIONS, STATES } from '../core/states';
import { Toasts } from '../shared/toasts';
import { Avatar, Icon } from '../shared/ui';
import { BookingDrawer } from './booking-drawer';
import { ConsultationModal } from './consultation-modal';

/** The mockup shows three doctors and three consultations; the rest is one click away. */
const FIRST_VIEW = 3;

@Component({
  selector: 'app-home',
  imports: [NgTemplateOutlet, RouterLink, Icon, Avatar, BookingDrawer, ConsultationModal],
  template: `
  <main class="page" [class.with-drawer]="selected()" [inert]="!!selected() && overlay.matches">
    <section class="hero"><span class="hero-icon"><app-icon name="stethoscope" size="44" /></span>
      <div><p class="eyebrow">Welcome to HealthLink</p><h1>Consult a Doctor</h1><p>Chat or video call with a licensed doctor, 9am–10pm daily.</p></div></section>
    <div class="columns">
      <section class="panel" aria-labelledby="doctors-title">
        <header class="panel-head"><app-icon name="users" size="28" /><div><h2 id="doctors-title">Available Doctors</h2>
          <p>Find the right doctor for your needs. All doctors are available for online consultations.</p></div></header>
        @if (doctors.error()) { <p class="alert" role="alert">Could not load doctors. <button type="button" class="link" (click)="doctors.reload()">Try again</button></p> }
        @else if (!doctors.hasValue()) { @for (i of [1, 2, 3]; track i) { <div class="skeleton doctor-loading"></div> } }
        @else {
          <div class="filters">
            <label class="filter"><app-icon name="pin" size="18" /><select aria-label="State" (change)="choose($any($event.target).value)">
              <option value="" [selected]="!place()">All states</option>
              @for (r of regions; track r.name) { <optgroup [label]="r.name">@for (s of r.states; track s.name) { <option [value]="s.name" [selected]="s.name === place()">{{ s.name }} ({{ count(s.name) }})</option> }</optgroup> }</select><app-icon name="down" size="14" /></label>
            @if (areas().length) { <label class="filter" animate.enter="fade-in"><app-icon name="pin" size="18" /><select aria-label="Area" (change)="choose(place()!, $any($event.target).value)">
              <option value="" [selected]="!spot()">All areas</option>@for (a of areas(); track a) { <option [value]="a" [selected]="a === spot()">{{ a }}</option> }</select><app-icon name="down" size="14" /></label> }
            <label class="filter"><app-icon name="stethoscope" size="18" /><select aria-label="Specialty" (change)="specialty.set($any($event.target).value)">
              <option value="" [selected]="!specialty()">All specialties</option>@for (s of specialties(); track s) { <option [value]="s" [selected]="s === specialty()">{{ s }}</option> }</select><app-icon name="down" size="14" /></label>
            @if (place() || specialty()) { <button type="button" class="link" (click)="clear()">Clear</button> }
          </div>
          @if (here().length) { <ng-container [ngTemplateOutlet]="list" [ngTemplateOutletContext]="{ $implicit: shown() }" />
            @if (shown().length < here().length) { <button type="button" class="ghost more" (click)="expanded.set(true)">Show all {{ here().length }} doctors</button> } }
          @else { <p class="empty">No {{ specialty() }} doctors {{ place() ? 'in ' + (spot() ? spot() + ', ' : '') + place() + ' yet' : 'are taking bookings right now' }}.</p> }
          @for (g of further(); track g.title) { <h3 class="nearby">{{ g.title }}</h3><ng-container [ngTemplateOutlet]="list" [ngTemplateOutletContext]="{ $implicit: g.doctors }" /> }
        }
      </section>
      <section class="panel mine" aria-labelledby="mine-title">
        <header class="panel-head stacked"><h2 id="mine-title"><app-icon name="calendar" size="26" />My Consultations</h2><p>View your upcoming and past consultations.</p></header>
        @if (mine.error()) { <p class="alert" role="alert">Could not load your consultations. <button type="button" class="link" (click)="mine.reload()">Try again</button></p> }
        @else if (!mine.hasValue()) { @for (i of [1, 2, 3]; track i) { <div class="skeleton visit"></div> } }
        @else { <ul class="visits">
          @for (c of recent(); track c.id; let i = $index) {
            <li [style.--i]="i" animate.enter="rise"><button type="button" class="visit" (click)="viewing.set(c)">
              <span class="bubble" [class.done]="c.status !== 'Scheduled'"><app-icon [name]="c.type" size="22" /></span>
              <span class="info"><strong>{{ c.doctorName }}</strong><span>{{ c.specialty }} · {{ c.type === 'chat' ? 'Chat' : 'Video Call' }}</span>
                <span class="when"><app-icon name="calendar" size="16" />{{ when(c.scheduledAt) }}</span></span>
              <span class="badge" [class]="c.status.toLowerCase()">{{ c.status }}</span><app-icon name="right" size="16" /></button></li>
          } @empty { <li class="empty">Nothing booked yet. Choose a doctor to get started.</li> }</ul>
          @if (mine.value().length > recent().length) { <a class="ghost more" routerLink="/my-consultations">View all {{ mine.value().length }} consultations</a> } }
      </section>
    </div>
  </main>
  <ng-template #list let-items><ul class="doctors">
    @for (d of $any(items); track d.id; let i = $index) {
      <li class="doctor" [class.on]="selected()?.id === d.id" [style.--i]="i" animate.enter="rise">
        <app-avatar [name]="d.name" [photo]="d.photo" />
        <div class="info"><h3>{{ d.name }}</h3><p class="spec"><app-icon name="stethoscope" size="18" />{{ d.specialty }}</p>
          @if (d.state) { <p class="spec"><app-icon name="pin" size="18" />{{ d.area }}, {{ d.state }}</p> }
          <p class="avail" [class.off]="!d.availableNow"><span>{{ d.availableNow ? 'Available now' : 'Next available from ' + hour(d.startHour) }}</span></p></div>
        <button type="button" class="primary" [attr.aria-label]="'Book Consultation with ' + d.name" (click)="open(d, $event)"><app-icon name="calendar" size="17" />Book Consultation</button>
      </li> }
  </ul></ng-template>
  @if (selected(); as d) {
    <div class="scrim" animate.enter="fade-in" animate.leave="fade-out" (click)="close()"></div>
    <app-booking-drawer [doctor]="d" animate.enter="slide-in" animate.leave="slide-out" (closed)="close()" (booked)="onBooked($event)" />
  }
  @if (viewing(); as c) { <app-consultation-modal [item]="c" role="patient" (closed)="viewing.set(null)" (changed)="onChanged($event)" /> }`,
})
export class Home {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  /** From ?state= and ?area=, so Back, refresh and shared links keep the filter. */
  readonly state = input<string>();
  readonly area = input<string>();
  readonly regions = REGIONS;
  readonly doctors = resource({ loader: () => this.api.doctors() });
  readonly mine = resource({ loader: () => this.api.consultations() });
  private readonly all = computed(() => (this.doctors.hasValue() ? this.doctors.value() : []));
  private readonly match = computed(() => STATES.find((s) => s.name === this.state()));
  readonly place = computed(() => this.match()?.name);
  /** Areas in the chosen state that have a doctor. */
  readonly areas = computed(() => [...new Set(this.all().filter((d) => d.state === this.place()).map((d) => d.area))].sort());
  readonly spot = computed(() => this.areas().find((a) => a === this.area()));
  readonly specialty = signal('');
  readonly specialties = computed(() => [...new Set(this.all().map((d) => d.specialty))].sort());
  private readonly filtered = computed(() => this.all().filter((d) => !this.specialty() || d.specialty === this.specialty()));
  private readonly inState = computed(() => this.filtered().filter((d) => !this.place() || d.state === this.place()));
  readonly here = computed(() => this.inState().filter((d) => !this.spot() || d.area === this.spot()));
  readonly expanded = signal(false);
  /** Only the unfiltered list is shortened; a filter always shows every match. */
  readonly shown = computed(() => (this.expanded() || this.place() || this.specialty() ? this.here() : this.here().slice(0, FIRST_VIEW)));
  /** Next closest choices: the rest of the state, then the states around it. */
  readonly further = computed(() => {
    const near = this.match()?.near ?? [];
    return [
      { title: `Elsewhere in ${this.place()}`, doctors: this.inState().filter((d) => this.spot() && d.area !== this.spot()) },
      { title: 'In nearby states', doctors: this.filtered().filter((d) => near.includes(d.state)).sort((a, b) => near.indexOf(a.state) - near.indexOf(b.state)) },
    ].filter((g) => g.doctors.length);
  });
  readonly recent = computed(() => (this.mine.hasValue() ? this.mine.value().slice(0, FIRST_VIEW) : []));
  readonly selected = linkedSignal<string | undefined, Doctor | null>({ source: this.place, computation: () => null });
  readonly viewing = signal<Consultation | null>(null);
  readonly when = whenLabel;
  readonly hour = hourLabel;
  /** Below this width the drawer covers the page, so the page must not take focus. */
  readonly overlay = matchMedia('(max-width: 1199px)');
  private opener: HTMLElement | null = null;

  count(state: string) { return this.all().filter((d) => d.state === state).length; }
  choose(state: string, area = '') { void this.router.navigate(['/home'], { queryParams: { state: state || null, area: area || null } }); }
  clear() { this.specialty.set(''); this.choose(''); }
  open(d: Doctor, e: Event) { this.opener = e.currentTarget as HTMLElement; this.selected.set(d); }
  close() {
    this.selected.set(null);
    setTimeout(() => this.opener?.focus()); // after the page stops being inert
  }
  onBooked(c: Consultation) {
    this.close();
    this.toasts.show(`Booked with ${c.doctorName} for ${whenLabel(c.scheduledAt)}.`);
    this.mine.reload();
  }
  onChanged(message: string) { this.toasts.show(message); this.mine.reload(); }
}
