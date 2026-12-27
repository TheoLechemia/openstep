import { AfterViewInit, Component, DestroyRef, inject, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { CommonModule } from '@angular/common';
import { BreakpointObserver } from '@angular/cdk/layout';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import * as L from 'leaflet';

import { MapComponent } from '../map/map.component';
import { BottomSheetComponent } from '../bottom-sheet/bottom-sheet.component';
import { ApiService } from '../api.service';
import { MapService } from '../map.service';
import { escapeHtml } from '../map-popup';

interface YearGroup {
  year: number;
  travels: any[];
}

/** Pins closer than this (in screen px) are merged, with a count badge */
const PIN_MERGE_DISTANCE = 46;
const DAY_MS = 864e5;
const LOCALE = 'fr-FR';

@Component({
  selector: 'app-travels',
  standalone: true,
  imports: [CommonModule, MapComponent, BottomSheetComponent, RouterLink, MatIconModule, MatSnackBarModule],
  templateUrl: './travels.component.html',
  styleUrl: './travels.component.scss',
  providers: [MapService],
})
export class TravelsComponent implements OnInit, AfterViewInit {
  private _api = inject(ApiService);
  private _mapService = inject(MapService);
  private _snackbar = inject(MatSnackBar);
  private _destroyRef = inject(DestroyRef);
  private _breakpoints = inject(BreakpointObserver);

  /** Most recent first */
  public travels: any[] = [];
  /** Travel in progress, or else the next one to start: shown on top */
  public featured: any = null;
  /** Desktop list (without the featured travel, already on top) */
  public groups: YearGroup[] = [];
  /** Mobile list (every travel) */
  public allGroups: YearGroup[] = [];
  public selected: any = null;

  public isMobile = false;
  /** Mobile only: bottom sheet expanded to the whole list */
  public mobileList = false;


  private _map?: L.Map;
  /** Steps of the travels already opened, by uuid (the list has only the first one) */
  private _steps = new Map<string, any[]>();
  private _pins = L.layerGroup();
  private _route = L.layerGroup();

  ngOnInit(): void {
    this._breakpoints.observe('(max-width: 767.98px)')
      .pipe(takeUntilDestroyed(this._destroyRef))
      .subscribe(state => {
        this.isMobile = state.matches;
        this.mobileList = false;
        this._fitView();
      });

    this._api.getTravels().subscribe({
      next: (travels: any[]) => {
        this.travels = [...travels].sort((a, b) => b.start_date.localeCompare(a.start_date));
        this.featured = this._findFeatured(this.travels);
        this.groups = this._groupByYear(this.travels.filter(t => t !== this.featured));
        this.allGroups = this._groupByYear(this.travels);
        this._initMap();
      },
      error: (err) => {
        this._snackbar.open(`Erreur ${err.status} | page : ${location.origin} | API : ${err.url}`, 'OK');
      },
    });
  }

  ngAfterViewInit(): void {
    // The child map component creates the Leaflet map in its ngOnInit
    this._initMap();
  }

  // ── Display helpers ───────────────────────────────────────────────────────

  stepsCount(travel: any): number {
    return travel.steps_count ?? 0;
  }

  stepsLabel(travel: any): string {
    const n = this.stepsCount(travel);
    return n === 0 ? 'aucune étape' : n === 1 ? '1 étape' : `${n} étapes`;
  }

  /** "Janvier 2027 · 4 étapes" */
  meta(travel: any): string {
    const month = toDate(travel.start_date).toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' });
    return `${capitalize(month)} · ${this.stepsLabel(travel)}`;
  }

  /** "5 janvier 2027" or "5 janvier 2027 → 12 février 2027" */
  dates(travel: any): string {
    const start = formatDay(travel.start_date);
    return travel.end_date ? `${start} → ${formatDay(travel.end_date)}` : start;
  }

  countdown(travel: any): string {
    const days = Math.round((toDate(travel.start_date).getTime() - today().getTime()) / DAY_MS);
    if (days > 1) return `Départ dans ${days} jours`;
    if (days === 1) return 'Départ demain';
    return 'En voyage';
  }

  // ── Actions ───────────────────────────────────────────────────────────────

  select(travel: any): void {
    this.selected = travel;
    this.mobileList = false;
    this._renderPins();
    this._renderRoute();
    if (this._steps.has(travel.uuid) || travel.steps_count < 2) {
      this._fitView();
      return;
    }
    this._api.getTravel(travel.uuid).subscribe({
      next: detail => {
        this._steps.set(travel.uuid, detail.steps?.features ?? []);
        // Another travel may have been selected meanwhile
        if (this.selected !== travel) return;
        this._renderRoute();
        this._fitView();
      },
      // No route: center on the first step
      error: () => this.selected === travel && this._fitView(),
    });
  }

  closeSelection(): void {
    this.selected = null;
    this._renderPins();
    this._renderRoute();
    this._fitView();
  }

  /** Mobile sheet dragged up (whole list) or down (carousel, or the selected travel) */
  setMobileList(expanded: boolean): void {
    this.mobileList = expanded;
  }

  zoomIn(): void {
    this._map?.zoomIn();
  }

  zoomOut(): void {
    this._map?.zoomOut();
  }

  copyShareLink(travel: any): void {
    const url = `${window.location.origin}${window.location.pathname}#/travel/${travel.uuid}`;
    navigator.clipboard.writeText(url).then(() => {
      this._snackbar.open('Lien copié dans le presse-papier', undefined, { duration: 2000 });
    });
  }

  // ── Data ──────────────────────────────────────────────────────────────────

  private _findFeatured(travels: any[]): any {
    const now = today().getTime();
    const inProgress = travels.find(t =>
      toDate(t.start_date).getTime() <= now && (!t.end_date || toDate(t.end_date).getTime() >= now));
    if (inProgress) return inProgress;
    // Travels are sorted most recent first: the last future one starts first
    const upcoming = travels.filter(t => toDate(t.start_date).getTime() > now);
    return upcoming[upcoming.length - 1] ?? null;
  }

  private _groupByYear(travels: any[]): YearGroup[] {
    const groups: YearGroup[] = [];
    for (const travel of travels) {
      const year = toDate(travel.start_date).getFullYear();
      let group = groups.find(g => g.year === year);
      if (!group) groups.push(group = { year, travels: [] });
      group.travels.push(travel);
    }
    return groups;
  }

  // ── Map ───────────────────────────────────────────────────────────────────

  /** Runs once both the map and the travels are there */
  private _initMap(): void {
    if (this._map || !this._mapService.map || !this.travels.length) return;
    this._map = this._mapService.map;
    this._pins.addTo(this._map);
    this._route.addTo(this._map);
    this._map.on('zoomend', () => this._renderPins());
    this._renderPins();
    this._fitView(false);
  }

  /** First step of the travel */
  private _position(travel: any): L.LatLng | null {
    const coords = travel.first_step;
    return coords ? L.latLng(coords[1], coords[0]) : null;
  }

  /** Every step once the travel is loaded, else the first one */
  private _routePoints(travel: any): L.LatLng[] {
    const steps = this._steps.get(travel.uuid);
    if (!steps) {
      const position = this._position(travel);
      return position ? [position] : [];
    }
    return steps
      .map((f: any) => f.geometry?.coordinates)
      .filter(Boolean)
      .map((c: number[]) => L.latLng(c[1], c[0]));
  }

  /** One pin per travel; pins too close on screen are merged */
  private _renderPins(): void {
    const map = this._map;
    if (!map) return;
    this._pins.clearLayers();

    const groups: { point: L.Point; travels: any[] }[] = [];
    // The selected travel first, so that it is never hidden in a group
    const located = this.travels
      .filter(t => this._position(t))
      .sort((a, b) => Number(b === this.selected) - Number(a === this.selected));
    for (const travel of located) {
      const point = map.latLngToLayerPoint(this._position(travel)!);
      const group = groups.find(g => g.point.distanceTo(point) < PIN_MERGE_DISTANCE);
      if (group) group.travels.push(travel);
      else groups.push({ point, travels: [travel] });
    }

    for (const group of groups) {
      const travel = group.travels[0];
      const isSelected = travel === this.selected;
      const merged = group.travels.length > 1 && !isSelected;
      const label = merged ? `${group.travels.length} voyages, zoomer` : travel.name;
      const icon = L.divIcon({
        className: '',
        iconSize: [52, 64],
        iconAnchor: [26, 62],
        html: `
          <button type="button" class="travel-pin ${isSelected ? 'travel-pin--selected' : ''}" aria-label="${escapeHtml(label)}">
            <span class="travel-pin-photo" style="background-image: url('${escapeHtml(travel.main_photo ?? '')}')"></span>
            ${merged ? `<span class="travel-pin-count">${group.travels.length}</span>` : ''}
          </button>`,
      });
      const marker = L.marker(this._position(travel)!, {
        icon,
        keyboard: false,
        zIndexOffset: isSelected ? 1000 : 0,
      });
      marker.on('click', () => {
        if (merged && map.getZoom() < map.getMaxZoom()) {
          map.flyToBounds(L.latLngBounds(group.travels.map(t => this._position(t)!)), this._fitOptions());
        } else {
          this.select(travel);
        }
      });
      this._pins.addLayer(marker);
    }
  }

  private _renderRoute(): void {
    this._route.clearLayers();
    const points = this.selected ? this._routePoints(this.selected) : [];
    if (points.length < 2) return;
    this._route.addLayer(L.polyline(points, { className: 'travel-route-casing', interactive: false }));
    this._route.addLayer(L.polyline(points, { className: 'travel-route', interactive: false }));
  }

  /** Room left on screen by the floating header, panel and cards */
  private _fitOptions(): L.FitBoundsOptions {
    if (this.isMobile) {
      return { paddingTopLeft: [40, 100], paddingBottomRight: [40, 330], maxZoom: 8 };
    }
    return { paddingTopLeft: [460, 100], paddingBottomRight: [100, this.selected ? 230 : 60], maxZoom: 8 };
  }

  /** Every travel, or the selected one */
  private _fitView(animate = true): void {
    const map = this._map;
    if (!map) return;
    const points = this.selected
      ? this._routePoints(this.selected)
      : this.travels.map(t => this._position(t)).filter((p): p is L.LatLng => !!p);
    if (!points.length) return;
    const bounds = L.latLngBounds(points);
    if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) map.flyToBounds(bounds, this._fitOptions());
    else map.fitBounds(bounds, this._fitOptions());
  }
}

/** 'YYYY-MM-DD' read as a local date (not UTC) */
function toDate(value: string): Date {
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

function today(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function formatDay(value: string): string {
  return toDate(value).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' });
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
