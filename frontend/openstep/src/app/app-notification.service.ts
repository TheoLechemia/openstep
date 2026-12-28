import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { ConfigService } from './config.service';

/** In-app notification (bell menu), built by the backend `get_notification()` */
export interface AppNotification {
  type: 'step' | 'comment';
  /** HTML, escaped by the backend */
  body: string;
  date: string;
  /** Frontend path of the step */
  link: string;
  /** After the last "mark all as read" */
  unread: boolean;
}

/** Notifications of the logged-in user: new steps of followed travels, comments on own travels */
@Injectable({ providedIn: 'root' })
export class AppNotificationService {
  private _http = inject(HttpClient);
  private _config = inject(ConfigService);

  /** Last notifications, read or not, most recent first */
  list(): Observable<AppNotification[]> {
    return this._http.get<AppNotification[]>(`${this._api}/notifications/`);
  }

  markAllRead(): Observable<void> {
    return this._http.post<void>(`${this._api}/notifications/read/`, {});
  }

  private get _api(): string {
    return this._config.config.API_ENDPOINT;
  }
}
