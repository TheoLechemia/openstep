import { inject, Injectable, isDevMode } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { SwPush } from '@angular/service-worker';
import { EMPTY, from, Observable, of } from 'rxjs';
import { catchError, filter, map, shareReplay, switchMap, take } from 'rxjs/operators';
import { ConfigService } from './config.service';

/**
 * Web Push subscriptions to travels. The state is always read from the API:
 *
 * - Logged-in users follow with their account (every device notified).
 * - Anonymous visitors follow with this browser, identified by its push endpoint.
 */
@Injectable({ providedIn: 'root' })
export class PushNotificationService {
  private _swPush = inject(SwPush);
  private _http = inject(HttpClient);
  private _config = inject(ConfigService);
  private _publicKey$?: Observable<string>;

  /**
   * False in browsers without Web Push (e.g. iOS outside the installed PWA).
   * In dev mode the button is shown anyway to work on the UI, but subscribing
   * fails: `ng serve` does not run the service worker.
   */
  get isSupported(): boolean {
    return (this._swPush.isEnabled || isDevMode()) && 'Notification' in window && 'PushManager' in window;
  }

  get isBlocked(): boolean {
    return 'Notification' in window && Notification.permission === 'denied';
  }

  /**
   * Attach this browser to the logged-in account, so that the travels followed
   * by the account (from any device) are also delivered here.
   * Does nothing if this browser never accepted notifications.
   */
  linkDeviceToAccount(): Observable<unknown> {
    return this._swPush.subscription.pipe(
      take(1),
      filter(sub => !!sub),
      switchMap(sub => this._http.post(`${this._api}/push/devices/`, sub!.toJSON())),
      catchError(() => EMPTY)
    );
  }

  /** Empty when push is not configured on the server. */
  publicKey(): Observable<string> {
    this._publicKey$ ??= this._http.get<{ public_key: string }>(`${this._api}/push/public-key/`).pipe(
      map(resp => resp.public_key),
      catchError(() => of('')),
      shareReplay(1)
    );
    return this._publicKey$;
  }

  isSubscribed(travelUuid: string): Observable<boolean> {
    if (!this.isSupported || Notification.permission !== 'granted') {
      return of(false);
    }
    return this._swPush.subscription.pipe(
      take(1),
      switchMap(sub => {
        // No browser subscription: this device cannot receive anything
        if (!sub) return of(false);
        return this._http
          .get<{ subscribed: boolean }>(this._travelUrl(travelUuid, sub.endpoint))
          .pipe(map(resp => resp.subscribed), catchError(() => of(false)));
      })
    );
  }

  /** Asks the notification permission if needed. Errors if the user refuses it. */
  subscribe(travelUuid: string): Observable<boolean> {
    return this.publicKey().pipe(
      switchMap(serverPublicKey => from(this._swPush.requestSubscription({ serverPublicKey }))),
      switchMap(sub => this._http.post(this._travelUrl(travelUuid), { subscription: sub.toJSON() })),
      map(() => true)
    );
  }

  unsubscribe(travelUuid: string): Observable<boolean> {
    return this._swPush.subscription.pipe(
      take(1),
      switchMap(sub => this._http.delete(this._travelUrl(travelUuid, sub?.endpoint))),
      map(() => false)
    );
  }

  private get _api(): string {
    return this._config.config.API_ENDPOINT;
  }

  private _travelUrl(travelUuid: string, endpoint?: string): string {
    // Encoded by hand: HttpParams leaves '+' unescaped, which the server would read as a space
    const query = endpoint ? `?device_endpoint=${encodeURIComponent(endpoint)}` : '';
    return `${this._api}/travels/${travelUuid}/subscription/${query}`;
  }
}
