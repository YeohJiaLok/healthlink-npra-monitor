import { Component, computed, inject, input, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { whenLabel } from '../core/format';
import type { Consultation } from '../core/models';
import { Toasts } from '../shared/toasts';
import { Icon } from '../shared/ui';
import { ConsultationModal } from './consultation-modal';

@Component({
  selector: 'app-my-consultations',
  imports: [RouterLink, Icon, ConsultationModal],
  template: `<main class="page">
    <section class="hero"><span class="hero-icon"><app-icon name="calendar" size="40" /></span><div><p class="eyebrow">Your bookings</p><h1>My Consultations</h1><p>View your upcoming and past consultations.</p></div></section>
    <section class="panel narrow">
      <div class="toolbar"><nav class="tabs" aria-label="Consultations">
        <a routerLink="/my-consultations" [attr.aria-current]="past() ? null : 'page'">Upcoming{{ mine.hasValue() ? ' (' + upcoming().length + ')' : '' }}</a>
        <a routerLink="/my-consultations" [queryParams]="{ show: 'past' }" [attr.aria-current]="past() ? 'page' : null">Past{{ mine.hasValue() ? ' (' + finished().length + ')' : '' }}</a></nav>
        <a class="primary" routerLink="/home"><app-icon name="plus" size="17" />Book a consultation</a></div>
      @if (mine.error()) { <p class="alert" role="alert">Could not load your consultations. <button type="button" class="link" (click)="mine.reload()">Try again</button></p> }
      @else if (!mine.hasValue()) { @for (i of [1, 2, 3]; track i) { <div class="skeleton visit"></div> } }
      @else { <ul class="visits">
        @for (c of past() ? finished() : upcoming(); track c.id; let i = $index) {
          <li [style.--i]="i" animate.enter="rise"><button type="button" class="visit" (click)="viewing.set(c)">
            <span class="bubble" [class.done]="c.status === 'Completed'"><app-icon [name]="c.type" size="22" /></span>
            <span class="info"><strong>{{ c.doctorName }}</strong><span>{{ c.specialty }} · {{ c.type === 'chat' ? 'Chat' : 'Video Call' }}</span>
              <span class="when"><app-icon name="calendar" size="16" />{{ when(c.scheduledAt) }}</span></span>
            <span class="badge" [class]="c.status.toLowerCase()">{{ c.status }}</span><app-icon name="right" size="16" /></button></li>
        } @empty { <li class="empty">{{ past() ? 'No past consultations yet.' : 'Nothing booked yet.' }}</li> }</ul> }
    </section></main>
    @if (viewing(); as c) { <app-consultation-modal [item]="c" role="patient" (closed)="viewing.set(null)" (changed)="changed($event)" /> }`,
})
export class MyConsultations {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  readonly show = input<string>(); // from ?show=
  readonly past = computed(() => this.show() === 'past');
  readonly mine = resource({ loader: () => this.api.consultations() });
  private readonly items = computed(() => (this.mine.hasValue() ? this.mine.value() : []));
  readonly upcoming = computed(() => this.items().filter((c) => c.status === 'Scheduled'));
  readonly finished = computed(() => this.items().filter((c) => c.status !== 'Scheduled'));
  readonly viewing = signal<Consultation | null>(null);
  readonly when = whenLabel;
  changed(message: string) { this.toasts.show(message); this.mine.reload(); }
}
