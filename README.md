# RideMap

Record cycling rides with your phone's GPS and see every street you've ridden — colour-coded by how many times.

**Live:** https://hamidtanhaei.github.io/ridemap/

- **Start / Finish** — records your GPS track (filters out bad fixes and jitter; keeps the screen awake; survives a page reload mid-ride).
- **Ridden-streets map** — after each ride, the track is snapped onto the OpenStreetMap street network (roads, streets, alleys, cycle paths) and those sections light up: blue 1×, green 2×, yellow 3×, orange 4×, red 5+. Tap a highlighted street to see its count.
- **Rides list** — distance, time, average speed, GPX export, delete (counts update), JSON backup/import.
- Everything is stored on your device (IndexedDB). No account, no server.

## How matching works
`js/geo.js` cuts every OSM way into ≤20 m pieces keyed by OSM node ids (so the same stretch of street always has the same key), samples the GPS track every 4 m, snaps each sample to the nearest piece within 20 m whose direction matches, and counts separate passes. Street data comes from Overpass (falls back to the OSM API) and is cached per ~1 km tile.

## Dev
Static site, no build. `python3 -m http.server` and open http://localhost:8000 (GPS needs HTTPS or localhost).
Test: `node test/match.test.mjs` (simulates two rides on real Amsterdam streets).

Note: mobile browsers pause GPS when the page is in the background or the screen is off, so keep the app open while riding.
