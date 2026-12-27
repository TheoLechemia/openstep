import { Injectable } from '@angular/core';
import * as L from "leaflet"

@Injectable()
export class MapService {
  map: L.Map;
  layers: any = {};
  constructor() {     
  }

  pointToLayer(feature, latLng) {         
    const icon = this.getIcon(feature, false);
    const marker = L.marker(latLng, {icon: icon});
    this.layers[feature.id] = marker;      
    return marker;
  }

  /**
   * Highlight a step and center the map on it.
   * offset: where the step should be on screen, from the center (px), e.g. to
   * keep it clear of a floating panel.
   */
  zoomOnLayer(idStep, zoomLevel=12, offset: L.PointExpression = [0, 0]) {
    
    // reset layer style not working ...    
    for(let key in this.layers) {      
      const currentLayer: L.Marker = this.layers[key];
      const regularIcon = this.getIcon(currentLayer.feature, false);      
      currentLayer.setIcon(regularIcon);
    }
    const layer = this.layers[idStep];
    const selectedIcon = this.getIcon(layer.feature, true)
    layer.setIcon(selectedIcon);
    
    if(layer) {
      // Zoom actually used (the tiles may stop before), for the offset to be right
      const zoom = Math.min(zoomLevel, this.map.getMaxZoom());
      const center = this.map.project(layer.getLatLng(), zoom).subtract(L.point(offset));
      this.map.setView(this.map.unproject(center, zoom), zoom)
    }
    
  }


  getIcon(feature, selected:boolean= false) {
    return L.divIcon({
      html:`<div class=" ${feature.properties.positional_step ? "positional-marker-container" : "observation-marker-container"} ${selected ? "selected-marker": ""} ${feature.properties.isLastStep ? "last-step": ""}">
          </div>
        </div>`,
      className: "",
      iconSize: 32,
      iconAnchor: [18, 28],
    } as any);
  }


  displayTravelLine(geojson) {
    const arrayCoords = [];
    geojson.features.forEach(feature => { 
      arrayCoords.push([feature.geometry.coordinates[1],feature.geometry.coordinates[0]])
    });
    
    const polyline = L.polyline(arrayCoords, {
      className: "polyline-primary"
    })
    
    polyline.addTo(this.map); 
    this.map.addLayer(polyline);
      var markerPatterns = L.polylineDecorator(polyline, {
        patterns: [
            {offset: 25, repeat: 120, symbol: L.Symbol.arrowHead({pixelSize: 15, pathOptions: {fillOpacity: 1, weight: 0, color: "#0c4122",}})}

        ]
    }).addTo(this.map);
  }
}
