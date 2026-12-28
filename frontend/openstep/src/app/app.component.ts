import { Component, inject, OnInit } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterModule, RouterOutlet } from '@angular/router';
import {MatBadgeModule} from '@angular/material/badge';


import {MatIconModule} from '@angular/material/icon';
import { InfodialogComponent } from './infodialog/infodialog.component';
import { LoginDialogComponent } from './login-dialog/login-dialog.component';

import {
  MatDialog,
} from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatMenuModule } from '@angular/material/menu';
import {MatDividerModule} from '@angular/material/divider';
import { ConfigService } from './config.service';
import { AuthService } from './auth.service';
import { CommonModule } from '@angular/common';
import { PushNotificationService } from './push-notification.service';
import { AppNotification, AppNotificationService } from './app-notification.service';
import { filter, switchMap } from 'rxjs';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterLink, RouterModule, CommonModule,MatDividerModule,  MatButtonModule, RouterOutlet, MatIconModule, MatMenuModule, InfodialogComponent, MatBadgeModule],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss'
})
export class AppComponent implements OnInit {
  public appName = "";
  /** Pages with a full screen map, under the floating header: home, travel, step */
  public isFullScreen = true;
  /** Last in-app notifications of the logged-in user, read or not */
  public notifications: AppNotification[] = [];
  constructor(private _appConfig: ConfigService, public auth: AuthService, private _router: Router){
    this.appName =  this._appConfig.config.APP_NAME;
  }
  readonly dialog = inject(MatDialog);
  private readonly _push = inject(PushNotificationService);
  private readonly _appNotif = inject(AppNotificationService);

  ngOnInit(): void {
    this._router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd)
    ).subscribe(e => {
      const path = e.urlAfterRedirects.split('?')[0];
      this.isFullScreen = path === '/' || /^\/travel\/[^/]+(\/step\/[^/]+)?$/.test(path);
    });

    // On login (or startup with a saved session): attach this browser to the
    // account, to receive the notifications of the travels it follows
    this.auth.user$.pipe(
      filter(user => !!user),
      switchMap(() => this._push.linkDeviceToAccount())
    ).subscribe();

    // Notifications of the logged-in user, emptied on logout
    this.auth.user$.subscribe(user => {
      this.notifications = [];
      if (user) this.loadNotifications();
    });
  }

  loadNotifications(): void {
    this._appNotif.list().subscribe(notifications => this.notifications = notifications);
  }

  markAllNotificationsRead(): void {
    this._appNotif.markAllRead().subscribe(() => this.notifications.forEach(notif => notif.unread = false));
  }

  get unreadNotificationsCount(): number {
    return this.notifications.filter(notif => notif.unread).length;
  }

  openDialog(): void {
    this.dialog.open(InfodialogComponent, {});
  }

  openLogin(): void {
    this.dialog.open(LoginDialogComponent, { width: '380px' });
  }

  logout(): void {
    this.auth.logout().subscribe(() => this._router.navigate(['/']));
  }
}

