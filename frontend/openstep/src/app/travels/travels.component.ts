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
import { buildMapPopup, formatPopupDate, MAP_POPUP_OPTIONS } from '../map-popup';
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
    marker.bindPopup(this.generatePopup(travel), MAP_POPUP_OPTIONS);
    marker.on('click', function (e) {
        this.openPopup();
    });
    return marker;
  }

  private generatePopup(travel: any): string {
    const stepsCount = travel.steps?.features?.length ?? 0;
    return buildMapPopup({
      title: travel.name,
      href: `./#/travel/${travel.uuid}`,
      cta: 'See the travel',
      cover: travel.main_photo,
      badge: { icon: 'place', text: `${stepsCount} step${stepsCount > 1 ? 's' : ''}` },
      dates: travel.end_date
        ? `${formatPopupDate(travel.start_date)} → ${formatPopupDate(travel.end_date)}`
        : formatPopupDate(travel.start_date),
      description: travel.description,
    });
  }

  copyShareLink(travel: any): void {
    const url = `${window.location.origin}${window.location.pathname}#/travel/${travel.uuid}`;
    navigator.clipboard.writeText(url).then(() => {
      this._snackbar.open('Link copy in clipboard !', undefined, { duration: 2000 });
    });
  }

}
