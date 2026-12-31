import { APP_INITIALIZER, importProvidersFrom, isDevMode, LOCALE_ID } from '@angular/core';
import { registerLocaleData } from '@angular/common';
import localeFr from '@angular/common/locales/fr';
import { provideServiceWorker } from '@angular/service-worker';

import { ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { provideRouter, withComponentInputBinding, withHashLocation } from '@angular/router';

import { routes } from './app.routes';
import { provideAnimations } from '@angular/platform-browser/animations';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { MAT_DATE_LOCALE, MatNativeDateModule } from '@angular/material/core';
import { ConfigService } from './config.service';
import { AuthService } from './auth.service';
import { authInterceptor } from './auth.interceptor';
import { lastValueFrom } from 'rxjs';

registerLocaleData(localeFr);

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes, withComponentInputBinding(), withHashLocation()),
    provideAnimations(),
    importProvidersFrom(MatNativeDateModule),
    // Angular pipes only know the registered locales: French, or English by default
    { provide: LOCALE_ID, useFactory: () => navigator.language.startsWith('fr') ? 'fr' : 'en-US' },
    { provide: MAT_DATE_LOCALE, useFactory: () => navigator.language },
    provideHttpClient(withInterceptors([authInterceptor])),
    // PWA: service worker only in production builds (needs HTTPS or localhost)
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
    {
      provide: APP_INITIALIZER,
      multi: true,
      deps: [ConfigService, AuthService],
      useFactory: (configService: ConfigService, authService: AuthService) => {
        return async () => {
          await configService.loadAppConfig();
          await lastValueFrom(authService.init());
        };
      },
    },
  ],
};
