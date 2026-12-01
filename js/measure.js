// Distance meter: tap the map to drop points; each leg shows its length, total in the corner.
import { haversine } from './geo.js';

export const fmtDist = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`);

export function createMeasure(map, { onChange } = {}) {
  const layer = L.layerGroup();
  let pts = [];       // L.Marker vertices
  let active = false;

  const vertexIcon = (i) => L.divIcon({ className: 'measure-vertex', html: `<span>${i + 1}</span>`, iconSize: [22, 22] });

  function redraw() {
    layer.eachLayer((l) => { if (!pts.includes(l)) layer.removeLayer(l); });
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1].getLatLng(), b = pts[i].getLatLng();
      const d = haversine([a.lat, a.lng], [b.lat, b.lng]);
      total += d;
      L.polyline([a, b], { color: '#0b0d0f', weight: 6, opacity: 0.55, interactive: false }).addTo(layer);
      L.polyline([a, b], { color: '#ffffff', weight: 3, dashArray: '8 6', interactive: false }).addTo(layer);
      const mid = L.latLng((a.lat + b.lat) / 2, (a.lng + b.lng) / 2);
      L.marker(mid, { interactive: false, icon: L.divIcon({ className: 'measure-label', html: `<span>${fmtDist(d)}</span>`, iconSize: null }) }).addTo(layer);
    }
    pts.forEach((m, i) => m.setIcon(vertexIcon(i)));
    onChange?.({ total, count: pts.length });
  }

  function add(latlng) {
    const m = L.marker(latlng, { draggable: true, icon: vertexIcon(pts.length), zIndexOffset: 2000 });
    m.on('drag', redraw);
    m.on('click', (e) => { // tap a point to remove it
      L.DomEvent.stopPropagation(e);
      pts = pts.filter((p) => p !== m);
      layer.removeLayer(m);
      redraw();
    });
    pts.push(m);
    m.addTo(layer);
    redraw();
  }

  function onMapClick(e) { if (active) add(e.latlng); }

  return {
    get active() { return active; },
    start() {
      active = true;
      layer.addTo(map);
      map.on('click', onMapClick);
      redraw();
    },
    stop() {
      active = false;
      map.off('click', onMapClick);
      this.clear();
      map.removeLayer(layer);
    },
    undo() {
      const m = pts.pop();
      if (m) layer.removeLayer(m);
      redraw();
    },
    clear() {
      pts = [];
      layer.clearLayers();
      redraw();
    },
  };
}
