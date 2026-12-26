import { Component, Input, ViewChild, ElementRef, CUSTOM_ELEMENTS_SCHEMA, AfterViewInit, inject, ChangeDetectorRef } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';

import { MapComponent } from '../map/map.component';
import { ApiService } from '../api.service';
import { MatIcon } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import {MatButtonModule} from '@angular/material/button';
import {MatDividerModule} from '@angular/material/divider';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import 'leaflet-polylinedecorator';
import { Router } from '@angular/router';
import { MapService } from '../map.service';
import { TravelService } from '../travel.service';
import { AuthService } from '../auth.service';
import { StepDialogService } from '../step-dialog.service';
import { buildMapPopup, formatPopupDate, MAP_POPUP_OPTIONS } from '../map-popup';
import { PushNotificationService } from '../push-notification.service';
import { filter, of, switchMap } from 'rxjs';
import type { FitBoundsOptions } from 'leaflet';


@Component({
  selector: 'app-travel-detaisl',
  standalone: true,
  imports: [CommonModule, MapComponent, MatIcon, MatCardModule, MatButtonModule, MatDividerModule, MatSnackBarModule, DatePipe],
  templateUrl: './travel-detail.component.html',
  styleUrl: './travel-detail.component.scss',
  providers: [MapService],
  schemas: [
    CUSTOM_ELEMENTS_SCHEMA
  ],
})
export class TravelDetailComponent implements AfterViewInit {
  constructor(private _api: ApiService, private _router : Router, public mapService: MapService, 
    private travelService : TravelService, public auth: AuthService,
    private _stepDialog: StepDialogService, private _cdr: ChangeDetectorRef,
    private _push: PushNotificationService, private _snackbar: MatSnackBar) {}
  /** Push notifications: button shown only when the browser and the server support them. */
  public notifAvailable = false;
  public notifSubscribed = false;
  public notifBusy = false;
  /** Carousel position, to hide the "go to start / end" arrows at the edges. */
  public atStart = true;
  /** Travel details (photo, description) unfolded in the travel card. */
  public detailsOpen = false;
  public atEnd = true;
  /** Frame the steps clear of the floating app header, travel card and carousel */
  public readonly fitOptions: FitBoundsOptions = matchMedia('(max-width: 767.98px)').matches
    ? { paddingTopLeft: [24, 170], paddingBottomRight: [24, 220] }
    : { paddingTopLeft: [40, 180], paddingBottomRight: [80, 290] };
  private _swiper: any;
  public travel: any = {}
  public nonPositionelSteps = []
  public steps: Array<any>;

  @Input()
  set uuid(uuidTravel: string) {
    // load travel and store it in travel service
    // it avoid loading it on each initinialization
    if (uuidTravel != this.travelService.currentTravelUuid) {
      this._api.getTravel(uuidTravel).subscribe(travel => {
        this.travelService.setTravel(travel)
      });
    }
  }

  get isOwner(): boolean {
    const user = this.auth.user;
    if (!user || !this.travel?.owners) return false;
    return this.travel.owners.includes(user.id);
  }

  ngAfterViewInit (): void {
    this.travelService.travel$.pipe(
      filter(travel => travel != null)
    ).subscribe(travel => {
      this.nonPositionelSteps = [];
      this.steps = travel.steps.features;
      travel.steps.features.forEach((step: any, index) => {
        if(!step.properties.positional_step) {
          this.nonPositionelSteps.push(step);
        }
        step.properties.isLastStep = index == travel.steps.features.length -1
      });
      this.mapService.displayTravelLine(travel.steps)
      this.travel = travel;
      this.loadNotificationState();

      // Force Angular to render the @for slides before Swiper measures slide widths
      this._cdr.detectChanges();

      const swiperEl = document.querySelector('swiper-container') as any;
      if (swiperEl.swiper) {
        // Already initialized: just update so it recalculates slide widths
        swiperEl.swiper.update();
        this.syncEdges();
      } else {
        const swiperParams = {
          gridRow: 1,
          mousewheel: true,
          slidesPerView: 1.5,
          initialSlide: this.travel.steps.features.length,
          breakpoints: {
            640: {
              slidesPerView: 2.5
            },
            1024: {
              slidesPerView: 5.5,
            },
          },
        };

        Object.assign(swiperEl, swiperParams);
        swiperEl.initialize();
        this._swiper = swiperEl.swiper;
        this._swiper.on('fromEdge reachBeginning reachEnd update', () => this.syncEdges());
        this.syncEdges();
      }
    })
  }

  /** Show the Subscribe button (or not) and its state, for the loaded travel. */
  private loadNotificationState(): void {
    // Hidden if the browser has no Web Push, or for owners (no need to be notified of their own steps)
    if (!this._push.isSupported || this.isOwner) {
      this.notifAvailable = false;
      return;
    }
    const uuid = this.travel.uuid;
    this._push.publicKey().pipe(
      switchMap(key => {
        // Empty key: push not configured on the server, keep the button hidden
        this.notifAvailable = !!key;
        // Ask the API whether this browser / account follows the travel
        return key ? this._push.isSubscribed(uuid) : of(false);
      })
    ).subscribe(subscribed => {
      // Another travel was opened meanwhile: ignore this stale answer
      if (uuid !== this.travel.uuid) return;
      this.notifSubscribed = subscribed;
      // Change detection is triggered manually in this component (Swiper)
      this._cdr.detectChanges();
    });
  }

  toggleNotifications(): void {
    if (this.notifBusy) return;
    this.notifBusy = true;
    const uuid = this.travel.uuid;
    const request$ = this.notifSubscribed ? this._push.unsubscribe(uuid) : this._push.subscribe(uuid);
    request$.subscribe({
      next: subscribed => {
        this.notifSubscribed = subscribed;
        this._snackbar.open(
          subscribed ? 'You will be notified of new steps' : 'Notifications turned off',
          undefined, { duration: 3000 });
      },
      error: () => {
        this.notifBusy = false;
        this._snackbar.open(
          this._push.isBlocked
            ? 'Notifications are blocked: allow them in your browser settings'
            : 'Could not update notifications, please try again',
          'OK', { duration: 5000 });
      },
      complete: () => (this.notifBusy = false),
    });
  }

  openAddStep(): void {
    this._stepDialog.openAddStep(this.travel).subscribe(travel => {
      this.travelService.setTravel(travel);
    });
  }

  openEditStep(step: any): void {
    this._stepDialog.openEditStep(this.travel, step).subscribe(travel => {
      this.travelService.setTravel(travel);
    });
  }

  goToDetail(idStep) {
    this._router.navigate(["travel", this.travel.uuid, "step", idStep])
  }

  generatePopup(feature): string {
    const props = feature.properties;
    const daysAgo = Math.round((Date.now() - new Date(props.date).getTime()) / (1000 * 3600 * 24));
    return buildMapPopup({
      title: props.name || 'Step',
      href: `./#/travel/${this.travel.uuid}/step/${feature.id}`,
      cta: 'See this step',
      cover: props.first_image?.thumb,
      badge: props.day_of_travel != null ? { icon: 'today', text: `Day ${props.day_of_travel}` } : undefined,
      dates: `${formatPopupDate(props.date)} · ${daysAgo} day${daysAgo > 1 ? 's' : ''} ago`,
    });
  }

  pointToLayer(feature, latLng) {    
    const marker = this.mapService.pointToLayer(feature, latLng);
    marker.bindPopup(this.generatePopup(feature), MAP_POPUP_OPTIONS);
    marker.on('click', function (e) {
        this.openPopup();
    });
    return marker;
  }

  goToStart(): void {
    this._swiper?.slideTo(0);
  }

  goToEnd(): void {
    this._swiper?.slideTo(this._swiper.slides.length - 1);
  }

  private syncEdges(): void {
    if (!this._swiper) return;
    this.atStart = this._swiper.isBeginning;
    this.atEnd = this._swiper.isEnd;
    this._cdr.detectChanges();
  }

}
