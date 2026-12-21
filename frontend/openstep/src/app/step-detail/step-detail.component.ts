import { Component, Input, inject, CUSTOM_ELEMENTS_SCHEMA, AfterViewInit, ContentChild, ElementRef, ViewChildren, QueryList, ViewChild, ChangeDetectorRef } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';

import { MatIcon } from '@angular/material/icon';
import {  CommonModule, DatePipe } from '@angular/common';
import * as L from "leaflet"
import PhotoSwipe from 'photoswipe';


import {
  MatDialog,
} from '@angular/material/dialog';
import { ApiService } from '../api.service';
import { MapComponent } from '../map/map.component';
import { MapService } from '../map.service';
import { MatDivider } from '@angular/material/divider';
import { ActivatedRoute, Router, RouterLink} from '@angular/router';
import {MatFormFieldModule, MatSuffix} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatListModule} from '@angular/material/list';
import { FormsModule } from '@angular/forms';
import { TravelService } from '../travel.service';
import { filter } from 'rxjs';
import { SwiperContainer } from 'swiper/element';
import { Swiper } from 'swiper/types';
import {MatProgressSpinnerModule} from '@angular/material/progress-spinner';
import { AuthService } from '../auth.service';
import { StepDialogService } from '../step-dialog.service';




@Component({
  selector: 'app-step-detail',
  standalone: true,
  imports: [RouterLink, DatePipe, FormsModule, MatSuffix, MatInputModule,MatListModule, MatFormFieldModule, MapComponent, MatDivider, MatButtonModule, DatePipe,  MatIcon, CommonModule, MatProgressSpinnerModule],
  templateUrl: './step-detail.component.html',
  styleUrl: './step-detail.component.scss',
  providers: [MapService],
  schemas: [CUSTOM_ELEMENTS_SCHEMA]

})
export class StepDetailComponent implements AfterViewInit  {
  constructor(private _api: ApiService, private _router: Router,   private _route: ActivatedRoute, private _mapService: MapService,  public travelService: TravelService, private _cd: ChangeDetectorRef) {}
  public steps: Array<any> = [];
  public step: any;
  public idStep_: number;
  public uuidTravel: string;
  public currentIdtravel: number;
  readonly dialog = inject(MatDialog);
  private _auth = inject(AuthService);
  private _stepDialog = inject(StepDialogService);
  public commentMessage: string;
  public commentFrom: string;
  public stepIndexInTravel: number;
  /** Media grid shows 4 tiles max (X / Bluesky style) until "+N" is clicked. */
  public mediaExpanded = false;
  @ViewChild('swiperRef')
  swiperRef: ElementRef | undefined;
  swiper?: Swiper;
  commentSigners = [
    "Tralalero Tralala",
    "Bombardiro Crocodilo",
    "Ballerina Cappuccina",
    "Chimpanzini Bananini",
    "Brr Brr Patapim",
    "Cappuccino Assassino",
    "Espressona Signora"
  ]

  ngAfterViewInit(): void {

    this._route.params.subscribe(route => {
      const currentUuidTravel = route["uuidTravel"];
      // TODO : ne pas recharger le travel à chaque fois !!
      this.step = null;
      const swipe = document.getElementById("left-swipper");
      swipe.style.display = "none"
      this.uuidTravel = currentUuidTravel;
      this.idStep_ =  parseInt(route["idStep"]);
      if(this.travelService.travel && this.travelService.travel.uuid == currentUuidTravel) {
        this.setStepsAndStep(this.travelService.travel, this.idStep_)
      }
      if(this.travelService.travel && this.travelService.travel.uuid != currentUuidTravel) {
          this._api.getTravel(currentUuidTravel).subscribe(travel => {
          this.travelService.setTravel(travel);
          this.setStepsAndStep(travel, this.idStep_)
        });
      }
      if(!this.travelService.travel) {
        this._api.getTravel(currentUuidTravel).subscribe(travel => {
          this.travelService.setTravel(travel);
          this.setStepsAndStep(travel, this.idStep_)
        });

      }
    })
  }

  zoomOnLayer() {
    // Moche mais trouve pas comment faire d'autre
    setTimeout(()=> {
          this._mapService.zoomOnLayer(this.idStep_, 15);

      }, 200)
  }

  setStepsAndStep(travel, idStep) {
      this.mediaExpanded = false;
      this.stepIndexInTravel = travel.steps.features.map(step => step.id).indexOf(idStep) | 0;
      this.steps = travel.steps.features;
      this.step = travel.steps.features.find(step => {
        return step.id == idStep
      });

      this._mapService.displayTravelLine(travel.steps);

      setTimeout(()=> {
    // Moche mais trouve pas comment faire d'autre

          this._mapService.zoomOnLayer(this.idStep_, 15);

      }, 200)
  }

  get isOwner(): boolean {
    const user = this._auth.user;
    const owners = this.travelService.travel?.owners;
    return !!user && !!owners && owners.includes(user.id);
  }

  openEditStep(): void {
    this._stepDialog.openEditStep(this.travelService.travel, this.step).subscribe(travel => {
      this.travelService.setTravel(travel);
      this.steps = travel.steps.features;
      this.step = this.steps.find(step => step.id == this.idStep_);
    });
  }

  goToStep(idStep) {
    this._router.navigate(['travel', this.uuidTravel, 'step', idStep]);
  }

  pointToLayer(feature, latLng) {
    // On délègue la création du marqueur au service (pour garder l'icône et
    // l'enregistrement dans layers, dont dépend zoomOnLayer), puis on ajoute
    // la navigation vers le step cliqué.
    const marker = this._mapService.pointToLayer(feature, latLng);
    if (!feature.properties.positional_step) {
      marker.on('click', () => this.goToStep(feature.id));
    }
    return marker;
  }

  get visibleMedias(): any[] {
    const medias = this.step?.properties.medias ?? [];
    return this.mediaExpanded ? medias : medias.slice(0, 4);
  }

  get hiddenMediaCount(): number {
    const total = this.step?.properties.medias.length ?? 0;
    return this.mediaExpanded ? 0 : Math.max(0, total - 4);
  }

  onTileClick(media: any, index: number, tile: HTMLElement): void {
    if (index === 3 && this.hiddenMediaCount > 0) {
      this.mediaExpanded = true;
      return;
    }
    if (media.media_type === 'video') {
      this.openVideoFullscreen(tile.querySelector('video'));
    } else {
      this.open(media);
    }
  }

  /** Plays a video tile in native fullscreen; back to a muted thumbnail on exit. */
  private openVideoFullscreen(video: HTMLVideoElement | null): void {
    if (!video) return;
    const reset = () => {
      if (document.fullscreenElement === video) return;
      video.pause();
      video.controls = false;
      video.muted = true;
      document.removeEventListener('fullscreenchange', reset);
      video.removeEventListener('webkitendfullscreen', reset);
    };
    video.controls = true;
    video.muted = false;
    if (video.requestFullscreen) {
      document.addEventListener('fullscreenchange', reset);
      video.requestFullscreen().catch(() => {});
    } else if ((video as any).webkitEnterFullscreen) {
      // iOS Safari: only the video element itself can go fullscreen
      video.addEventListener('webkitendfullscreen', reset);
      (video as any).webkitEnterFullscreen();
    }
    video.play().catch(() => {});
  }

  /** Opens the clicked image in a PhotoSwipe fullscreen gallery (images only). */
  async open(media) {
    const images = this.step.properties.medias.filter(m => m.media_type !== 'video');
    const index = images.indexOf(media);
    const dataSource = await Promise.all(images.map(async m => {
      // Thumbnail in the grid: opening/closing zoom animation starts from it.
      const element = document.querySelector<HTMLImageElement>(`.media-grid img[data-media-id="${m.id}"]`);
      const { width, height } = await this.imageSize(m, element);
      return { src: m.src, msrc: m.thumb || m.src, width, height, alt: m.caption || '', element, thumbCropped: true };
    }));

    const pswp = new PhotoSwipe({
      dataSource,
      index,
      bgOpacity: 1,
      showHideAnimationType: 'zoom',
      wheelToZoom: true,
      padding: { top: 0, bottom: 0, left: 0, right: 0 },
    });

    // Caption at the bottom (PhotoSwipe has none built in)
    pswp.on('uiRegister', () => {
      pswp.ui.registerElement({
        name: 'caption',
        order: 9,
        isButton: false,
        appendTo: 'root',
        onInit: (el) => {
          pswp.on('change', () => {
            const caption = pswp.currSlide?.data.alt ?? '';
            el.textContent = caption;
            el.hidden = !caption;
          });
        },
      });
    });

    pswp.init();
  }

  /** Dimensions from the API; for older medias without them, read them from the image. */
  private async imageSize(media: any, element: HTMLImageElement | null): Promise<{ width: number; height: number }> {
    if (media.width && media.height) {
      return { width: media.width, height: media.height };
    }
    if (element?.complete && element.naturalWidth) {
      return { width: element.naturalWidth, height: element.naturalHeight };
    }
    const img = new Image();
    img.src = media.src;
    try {
      await img.decode();
      return { width: img.naturalWidth, height: img.naturalHeight };
    } catch {
      return { width: 1500, height: 1000 };
    }
  }

  nextStep() {
    let nextIndex = this.stepIndexInTravel + 1;
    let nextStepIsPositional = true;
    while(nextStepIsPositional && nextIndex != this.steps.length) {
      let nextStep = this.steps[nextIndex];
      if(nextStep.properties.positional_step) {
        nextIndex += 1;
      } else {
        nextStepIsPositional = false;
      }
    }

    if(nextIndex != this.steps.length) {
      this.goToStep(this.steps[nextIndex].id);
    }
  }

  previousStep() {
    let previousIndex = this.stepIndexInTravel - 1;
    let previousStepIsPositional = true;
    while(previousStepIsPositional && previousIndex >= 0) {
      let previousStep = this.steps[previousIndex];
      if(previousStep.properties.positional_step) {
        previousIndex -= 1;
      } else {
        previousStepIsPositional = false;
      }
    }

    if(previousIndex >= 0) {
      this.goToStep(this.steps[previousIndex].id);
    }
  }

  addComment(){
    const from = (this.commentFrom && this.commentFrom.length > 0)
      ? this.commentFrom
      : "Anonymous "+this.commentSigners[Math.floor(Math.random() * this.commentSigners.length)];

    const payload = {
      step: this.step.id,
      message: this.commentMessage,
      _from: from
    };

    this._api.postComment(payload).subscribe(comment => {
      this.commentMessage = '';
      this.commentFrom = '';
      this.step.properties.comments.push(comment);
    });
  }

}
