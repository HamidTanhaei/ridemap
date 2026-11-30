// Overpass QL for every rideable way (roads, streets, alleys, paths) in a bbox.
const EXCLUDE =
  'motorway|motorway_link|proposed|construction|platform|bus_stop|elevator|corridor|raceway|abandoned|razed|rest_area|services';

export function overpassQuery([s, w, n, e]) {
  return `[out:json][timeout:60];way["highway"]["highway"!~"^(${EXCLUDE})$"]["area"!="yes"](${s},${w},${n},${e});out body geom qt;`;
}
