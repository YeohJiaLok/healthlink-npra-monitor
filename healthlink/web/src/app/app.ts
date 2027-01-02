import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { errorMessage } from './core/api';
import { Auth, HOME } from './core/auth';
import { ToastOutlet, Toasts } from './shared/toasts';
import { Avatar, Icon, Logo, Modal } from './shared/ui';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, ToastOutlet, Avatar, Icon, Logo, Modal],
  template: `
    @if (auth.user(); as u) {
      <header class="topbar">
        <a [routerLink]="home[u.role]" aria-label="HealthLink home"><app-logo /></a>
        <nav aria-label="Main"><a [routerLink]="home[u.role]" routerLinkActive="active" ariaCurrentWhenActive="page"><app-icon name="home" size="22" /><span>Home</span></a>
          @if (u.role === 'patient') { <a routerLink="/records" routerLinkActive="active" ariaCurrentWhenActive="page"><app-icon name="file" size="22" /><span>My Records</span></a> }</nav>
        <div class="account" (keydown.escape)="menu.set(false)">
          <button type="button" class="account-button" [attr.aria-label]="'Account menu, ' + u.name + ', ' + u.role" [attr.aria-expanded]="menu()" (click)="menu.set(!menu())">
            <app-avatar [name]="u.name" [size]="38" /><span><strong>{{ u.name }}</strong><small class="cap">{{ u.role }}</small></span><app-icon name="down" size="14" /></button>
          @if (menu()) {
            <div class="menu-away" (click)="menu.set(false)"></div>
            <div class="menu" animate.enter="pop" animate.leave="fade-out"><p>{{ u.email }}</p>
              <button type="button" (click)="changePassword()"><app-icon name="lock" size="18" />Change password</button>
              <button type="button" (click)="logout()"><app-icon name="logout" size="18" />Sign out</button></div>
          }
        </div>
      </header>
    }
    <router-outlet /><app-toasts />
    @if (auth.justRegistered() && auth.user(); as u) {
      <app-modal heading="Registration successful" (closed)="auth.justRegistered.set(false)">
        <div class="success"><svg viewBox="0 0 80 80" width="80" height="80" aria-hidden="true"><circle cx="40" cy="40" r="37" /><path pathLength="1" d="M24 41l11 11 21-23" /></svg>
          <p>Welcome, <strong>{{ u.name }}</strong>. Your account is ready and you are signed in.</p>
          <p>Add your allergies and medical conditions now, so your doctor can see them before your first consultation.</p></div>
        <div class="actions"><button type="button" class="ghost" (click)="auth.justRegistered.set(false)">Later</button><button type="button" class="primary" (click)="completeProfile()">Complete health profile</button></div>
      </app-modal> }`,
})
export class App {
  readonly auth = inject(Auth);
  private readonly toasts = inject(Toasts);
  readonly home = HOME;
  readonly menu = signal(false);
  private readonly router = inject(Router);
  completeProfile() {
    this.auth.justRegistered.set(false);
    void this.router.navigateByUrl('/records?tab=profile');
  }
  changePassword() { this.menu.set(false); void this.router.navigateByUrl('/account/password'); }
  async logout() {
    this.menu.set(false);
    try { await this.auth.logout(); } catch (err) { this.toasts.show(errorMessage(err), 'error'); }
  }
}
