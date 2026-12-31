import { afterNextRender, Component, computed, ElementRef, input, linkedSignal, numberAttribute, output, viewChild } from '@angular/core';

const ICONS = {
  home: 'M3 11l9-8 9 8M5 9.5V20h5v-6h4v6h5V9.5',
  stethoscope: 'M5.5 3H4a1 1 0 0 0-1 1v4.5a5 5 0 0 0 10 0V4a1 1 0 0 0-1-1h-1.5M8 13.500V16a5 5 0 0 0 10.500 0v-2M18.500 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  calendar: 'M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM4 10h16M8 3v4M16 3v4',
  video: 'M4 6h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM15 11l6-4v10l-6-4',
  chat: 'M5 4h14a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H8l-4 4V5a1 1 0 0 1 1-1zM8 9h8M8 12.500h5',
  users: 'M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM2.500 20c0-3.500 2.900-6 6.500-6s6.500 2.500 6.500 6zM15.500 4.200a3.500 3.500 0 0 1 0 6.600M18 14.500c2.100.8 3.500 2.800 3.500 5.500',
  close: 'M5 5l14 14M19 5L5 19',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  right: 'M9 5l7 7-7 7',
  down: 'M5 9l7 7 7-7',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 7.800v.2',
  lock: 'M7 10h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM8 10V7a4 4 0 0 1 8 0v3M12 14.500v2',
  file: 'M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v5h5M12 11.5v6M9 14.500h6',
  pin: 'M12 21s-7-6-7-11.500a7 7 0 0 1 14 0C19 15 12 21 12 21zM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z',
  plus: 'M12 5v14M5 12h14',
  logout: 'M10 4H5v16h5M9 12h11M16 8l4 4-4 4',
} as const;
export type IconName = keyof typeof ICONS;

@Component({
  selector: 'app-icon',
  template: `<svg viewBox="0 0 24 24" [attr.width]="size()" [attr.height]="size()" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path [attr.d]="d()" /></svg>`,
  host: { class: 'icon' },
})
export class Icon {
  readonly name = input.required<IconName>();
  readonly size = input(20, { transform: numberAttribute });
  readonly d = computed(() => ICONS[this.name()]);
}

@Component({ selector: 'app-logo', template: `<img src="favicon.svg" alt="" width="38" height="34" /><span>HealthLink</span>`, host: { class: 'logo' } })
export class Logo {}

@Component({
  selector: 'app-avatar',
  template: `@if (photo() && !missing()) { <img [src]="'img/' + photo() + '.jpg'" alt="" (error)="missing.set(true)" /> } @else { <span aria-hidden="true">{{ initials() }}</span> }`,
  host: { class: 'avatar', '[style.--size.px]': 'size()' },
})
export class Avatar {
  readonly name = input.required<string>();
  readonly photo = input<string | null>(null);
  readonly missing = linkedSignal(() => this.photo() === null); // no picture file: show initials
  readonly size = input(100, { transform: numberAttribute });
  readonly initials = computed(() => {
    const words = this.name().replace(/^Dr\.?\s+/i, '').split(/\s+/);
    return (words.length > 1 ? words[0][0] + words.at(-1)![0] : words[0].slice(0, 2)).toUpperCase();
  });
}

/** Native <dialog>: focus trap, Escape and background inertness come from the browser. */
@Component({
  selector: 'app-modal',
  imports: [Icon],
  template: `<dialog #dialog class="modal" aria-labelledby="modal-title" (close)="closed.emit()" (mousedown)="backdrop($event)">
    <div class="modal-body">
      <header><h2 id="modal-title">{{ heading() }}</h2>
        <button type="button" class="icon-button" aria-label="Close" (click)="dialog.close()"><app-icon name="close" /></button></header>
      <ng-content />
    </div>
  </dialog>`,
})
export class Modal {
  readonly heading = input.required<string>();
  readonly closed = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  constructor() { afterNextRender(() => this.dialog().nativeElement.showModal()); }
  close() { this.dialog().nativeElement.close(); }
  backdrop(e: MouseEvent) { if (e.target === this.dialog().nativeElement) this.close(); }
}
