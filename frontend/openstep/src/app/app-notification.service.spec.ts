import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { AppNotification, AppNotificationService } from './app-notification.service';
import { ConfigService } from './config.service';

describe('AppNotificationService', () => {
  let service: AppNotificationService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ConfigService, useValue: { config: { API_ENDPOINT: '/api' } } },
      ],
    });
    service = TestBed.inject(AppNotificationService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists the notifications', () => {
    const notifications: AppNotification[] = [
      { type: 'step', body: '<strong>Porto</strong> Trip', date: '2026-12-28T10:00:00', link: '/travel/abc/step/1', unread: true },
    ];
    let result: AppNotification[] | undefined;
    service.list().subscribe(resp => (result = resp));

    const req = http.expectOne('/api/notifications/');
    expect(req.request.method).toBe('GET');
    req.flush(notifications);
    expect(result).toEqual(notifications);
  });

  it('marks all notifications as read', () => {
    let done = false;
    service.markAllRead().subscribe(() => (done = true));

    const req = http.expectOne('/api/notifications/read/');
    expect(req.request.method).toBe('POST');
    req.flush(null, { status: 204, statusText: 'No Content' });
    expect(done).toBeTrue();
  });
});
