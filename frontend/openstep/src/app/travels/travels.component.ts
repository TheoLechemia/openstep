import { Component, OnInit } from '@angular/core';
import { MapComponent } from '../map/map.component';
import { RouterLink, RouterLinkActive, RouterModule, RouterOutlet, Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';

import { ApiService } from '../api.service';
import { MapService } from '../map.service';
import { TravelService } from '../travel.service';
@Component({
  selector: 'app-travels',
  standalone: true,
  imports: [CommonModule, MapComponent, RouterLink, RouterLinkActive, RouterOutlet, MatCardModule, MatIconModule, MatButtonModule, MatSnackBarModule],
  templateUrl: './travels.component.html',
  styleUrl: './travels.component.scss',
  providers: [MapService, TravelService]
})
export class TravelsComponent implements OnInit {
  public travels: Array<any> = [];
  public geojson:any;
  constructor(private _api: ApiService, private _mapService: MapService, private stepsserv: TravelService, private _snackbar: MatSnackBar, private _router: Router) {}

  ngOnInit(): void {
    this._api.getTravels().subscribe((travels: Array<any>) => {
      this.travels = travels;
      const generatedGeojson = {
        "type": "FeatureCollection",
        "features": []
      }
      this.travels.forEach(travel => {
        if (travel.steps.features.length > 0 ) {
          generatedGeojson.features.push(travel.steps.features[0])
        }
      });
      this.geojson = generatedGeojson;
      
      
    })
  }
  goToTravel(uuid: string): void {
    this._router.navigate(['/travel', uuid]);
  }

  pointToLayer(feature, latLng) {    
    const marker = this._mapService.pointToLayer(feature, latLng);
    // The step feature only carries a light travel; use the full one (photo, dates, steps).
    const travel = this.travels.find(t => t.uuid === feature.properties.travel.uuid) ?? feature.properties.travel;
    marker.bindPopup(this.generatePopup(travel), {
      className: 'travel-leaflet-popup',
      minWidth: 280,
      maxWidth: 280,
    });
    marker.on('click', function (e) {
        this.openPopup();
    });
    return marker;
  }

  private generatePopup(travel: any): string {
    const esc = (v: any) => String(v ?? '').replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fmt = (d: string | null) => {
      if (!d) return '';
      const [y, m, day] = d.split('-').map(Number);
      return new Date(y, m - 1, day).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    };
    const stepsCount = travel.steps?.features?.length ?? 0;
    const dates = travel.end_date
      ? `${fmt(travel.start_date)} → ${fmt(travel.end_date)}`
      : fmt(travel.start_date);
    const cover = travel.main_photo
      ? `<div class="tp-cover" style="background-image: url('${esc(travel.main_photo)}')">`
      : `<div class="tp-cover tp-cover--empty">`;

    return `
      <div class="travel-popup">
        ${cover}
          <span class="tp-badge"><span class="material-icons">place</span>${stepsCount} step${stepsCount > 1 ? 's' : ''}</span>
          <h3 class="tp-title">${esc(travel.name)}</h3>
        </div>
        <div class="tp-body">
          ${dates ? `<div class="tp-dates"><span class="material-icons">calendar_month</span>${esc(dates)}</div>` : ''}
          ${travel.description ? `<p class="tp-desc">${esc(travel.description)}</p>` : ''}
          <a class="tp-cta" href="./#/travel/${esc(travel.uuid)}">
            See the travel <span class="material-icons">arrow_forward</span>
          </a>
        </div>
      </div>`;
  }

  copyShareLink(travel: any): void {
    const url = `${window.location.origin}${window.location.pathname}#/travel/${travel.uuid}`;
    navigator.clipboard.writeText(url).then(() => {
      this._snackbar.open('Link copy in clipboard !', undefined, { duration: 2000 });
    });
  }

}
