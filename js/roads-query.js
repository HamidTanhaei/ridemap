// Overpass QL for every rideable way (roads, streets, alleys, paths) in a bbox.
const EXCLUDE =
  'motorway|motorway_link|proposed|construction|platform|bus_stop|elevator|corridor|raceway|abandoned|razed|rest_area|services';

export function overpassQuery([s, w, n, e]) {
  return `[out:json][timeout:60];way["highway"]["highway"!~"^(${EXCLUDE})$"]["area"!="yes"](${s},${w},${n},${e});out body geom qt;`;
}

// Convert an OSM API /map.json response into Overpass-style ways (highways only).
export function osmApiToWays(j) {
  const nodes = new Map();
  for (const el of j.elements) if (el.type === 'node') nodes.set(el.id, el);
  return j.elements
    .filter((el) => el.type === 'way' && el.tags?.highway && el.tags.area !== 'yes' &&
      !new RegExp(`^(${EXCLUDE})$`).test(el.tags.highway))
    .map((el) => ({
      ...el,
      geometry: el.nodes.map((id) => {
        const nd = nodes.get(id);
        return nd ? { lat: nd.lat, lon: nd.lon } : null;
      }),
    }));
}
