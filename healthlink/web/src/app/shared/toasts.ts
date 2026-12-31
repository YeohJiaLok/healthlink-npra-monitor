import { Component, inject, Injectable, signal } from '@angular/core';

interface Toast { id: number; text: string; kind: 'success' | 'error' }

@Injectable({ providedIn: 'root' })
export class Toasts {
  readonly items = signal<Toast[]>([]);
  private next = 0;
  show(text: string, kind: Toast['kind'] = 'success') {
    const id = ++this.next;
    this.items.update((t) => [...t.slice(-2), { id, text, kind }]);
    setTimeout(() => this.dismiss(id), kind === 'error' ? 7000 : 4000);
  }
  dismiss(id: number) { this.items.update((t) => t.filter((x) => x.id !== id)); }
}

@Component({
  selector: 'app-toasts',
  template: `<div class="toasts" role="status" aria-live="polite">
    @for (t of toasts.items(); track t.id) {
      <button type="button" class="toast" [class.error]="t.kind === 'error'" animate.enter="toast-in" animate.leave="toast-out"
        (click)="toasts.dismiss(t.id)">{{ t.text }}</button>
    }
  </div>`,
})
export class ToastOutlet { readonly toasts = inject(Toasts); }
