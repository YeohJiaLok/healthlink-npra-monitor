import { Component, inject, resource, signal } from '@angular/core';
import { Api } from '../core/api';
import { whenLabel } from '../core/format';
import type { Consultation } from '../core/models';
import { Toasts } from '../shared/toasts';
import { Icon } from '../shared/ui';
import { ConsultationModal } from './consultation-modal';

@Component({
  selector: 'app-schedule',
  imports: [Icon, ConsultationModal],
  template: `<main class="page">
    <section class="hero"><span class="hero-icon"><app-icon name="calendar" size="40" /></span><div><p class="eyebrow">Doctor workspace</p><h1>My Schedule</h1><p>Open a consultation to read the reason for visit and complete it.</p></div></section>
    <section class="panel narrow">
      @if (list.error()) { <p class="alert" role="alert">Could not load your schedule. <button type="button" class="link" (click)="list.reload()">Try again</button></p> }
      @else if (!list.hasValue()) { @for (i of [1, 2, 3]; track i) { <div class="skeleton visit"></div> } }
      @else { <ul class="visits">
        @for (c of list.value(); track c.id; let i = $index) {
          <li [style.--i]="i" animate.enter="rise"><button type="button" class="visit" (click)="viewing.set(c)">
            <span class="bubble" [class.done]="c.status !== 'Scheduled'"><app-icon [name]="c.type" size="22" /></span>
            <span class="info"><strong>{{ c.patientName }}</strong><span class="clip">{{ c.reason }}</span><span class="when"><app-icon name="calendar" size="16" />{{ when(c.scheduledAt) }}</span></span>
            <span class="badge" [class]="c.status.toLowerCase()">{{ c.status }}</span><app-icon name="right" size="16" /></button></li>
        } @empty { <li class="empty">No consultations yet.</li> }
      </ul> }
    </section></main>
    @if (viewing(); as c) { <app-consultation-modal [item]="c" role="doctor" (closed)="viewing.set(null)" (changed)="changed($event)" /> }`,
})
export class Schedule {
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  readonly list = resource({ loader: () => this.api.consultations() });
  readonly viewing = signal<Consultation | null>(null);
  readonly when = whenLabel;
  changed(message: string) { this.toasts.show(message); this.list.reload(); }
}
