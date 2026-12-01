# 01 — Gamification: trophies, streaks, records

**Status:** Phase 1 shipped 2026-12-01 (APK 1.0.25) · Phase 2–3 planned
**Owner:** Hamid · **App:** RideMap (web + Android APK)

## 1. Problem

RideMap records rides and paints the streets you've ridden, but nothing rewards riding *again*. Once the novelty wears off there's no reason to open the app tomorrow. We want riders to **move more**: ride more often, ride further, climb, and explore new streets.

## 2. Goals / non-goals

**Goals**
- Give riders frequent, visible rewards for riding: trophies (badges), streaks and personal records.
- Make every trophy **shareable as an image** (Instagram / Telegram / WhatsApp), so riders show off and pull friends in.
- Celebrate at the moment of success: a ride-end summary showing what was just earned.
- Lean on what only RideMap knows: the ridden-streets map (exploration), hill data (climb), weather and air quality.
- Work fully on-device and offline: no account, no server, no leaderboard backend.

**Non-goals (for now)**
- Social feeds, friends, leaderboards (need accounts and a server).
- Paid rewards or real-world prizes.

## 3. Users and motivation levers

| Lever | Feature |
|---|---|
| Progress you can see | Trophy case with locked trophies and progress bars ("62 / 100 km") |
| Consistency | Day streak with a 🔥 counter on the Today card |
| Mastery | Personal records (longest, fastest, biggest climb, most new streets) |
| Exploration | New-street trophies (Phase 2: neighbourhood % and fog of war) |
| Social proof | Share card image for every trophy |
| Surprise / delight | Ride-end celebration: animated medals, confetti, "New record!" |

## 4. Trophies (Phase 1 catalogue)

Every trophy is a medal with a **tier**: bronze → silver → gold → platinum (or a single-tier "special" medal). A trophy is earned once; the earned date is the end of the ride that crossed the threshold. Trophies are computed by replaying all rides in order, so deleting a ride or importing a backup recomputes them correctly.

| Family | Tiers (threshold) | Notes |
|---|---|---|
| **Total distance** | 10 · 50 · 100 · 250 · 500 · 1000 km | names: First Steps → Tehran–Isfahan (and back) |
| **Long ride** (single ride) | 5 · 20 · 50 · 100 km | 100 km = "Century" |
| **Climber** (total climb) | Milad Tower 435 m · Tochal 3,964 m · Damavand 5,610 m · Everest 8,849 m | climb from terrain data per ride |
| **Explorer** (new streets, total) | 1 · 10 · 50 · 100 km | first-time-ridden street km |
| **Streak** (consecutive ride days) | 3 · 7 · 14 · 30 days | a ride day = ≥ 1 km that day |
| **Rings** (days with all 3 rings closed) | 1 · 7 · 30 days | uses the Activity goals |
| **Early bird** | ride started before 07:00 | special |
| **Night owl** | ride started at/after 22:00 | special |
| **Friday rider** | 4 rides on Fridays | special (Iranian weekend) |
| **Speedster** | ride ≥ 5 km at ≥ 20 km/h average | special |
| **Rain rider** | ride while it was raining | weather snapshot at ride end |
| **Hot day** / **Cold day** | ride at ≥ 35 °C / ≤ 3 °C | weather snapshot |
| **Clean air** | ride when US AQI ≤ 50 | air-quality snapshot |

**Personal records** (shown in Activity and in the ride-end summary when broken): longest ride, fastest average (ride ≥ 2 km), biggest climb in a ride, most new streets in a ride.

**Streak:** current and best consecutive ride days. Shown on the Today chip (🔥 N) and Activity.

## 5. UX

### 5.1 Trophy case (Activity → Awards)
- An "Awards" section on the Activity home: a count ("12 of 40"), the latest earned medals, then the full grid by family.
- Earned = full-colour medal; locked = grey silhouette with a progress bar and "62 / 100 km".
- Tap → **trophy detail**: big medal with a slow shine, name, description, earned date and ride, progress to the next tier, and a **Share** button.

### 5.2 Share card (the "screenshot")
- A 1080 × 1350 PNG made on the device: dark gradient background, glowing medal, trophy name, the line that earned it ("100 km ridden in total"), earned date, the rider's headline stats (total km, streak, trophies) and RideMap branding.
- Android app: opens the system share sheet (Instagram, Telegram, WhatsApp, Save to Photos…).
- Web: uses the browser's share sheet when it can share files; otherwise downloads the PNG.

### 5.3 Ride-end celebration
After a ride is saved and matched:
- A full-screen sheet: "Ride complete", the day's rings animating, distance / time / climb / new streets.
- "New record!" rows for any personal record broken.
- Each new trophy pops in with confetti; tap one to open its detail and share it.

### 5.4 Today chip
Adds 🔥 streak days next to today's km when the streak is ≥ 2.

## 6. Data

- `ride.climb` (m): computed once from terrain tiles after the ride is matched; old rides are back-filled quietly in the background.
- `ride.weather` `{ code, temp, aqi }`: snapshot from the weather strip's latest data at ride end (only if it's less than 2 h old and near the ride).
- `localStorage['ridemap-awards-seen']`: trophy ids the rider has already seen, so the celebration shows only new ones.
- Everything else is derived by the pure `js/awards.js` from rides + segments + goals.

## 7. Phases

**Phase 1 (this plan):** awards engine, ride climb + weather snapshot, medal art, trophy case, trophy detail + share card + native share, streaks + personal records, ride-end celebration.

**Phase 2 (next):**
- Neighbourhood exploration %: district boundaries from OSM, "Tehransar 34% explored" with district trophies.
- Fog of war: unexplored areas darkened on the map.
- Streak freeze on rainy / polluted days (historical weather lookup).

**Phase 3 (later):** XP and levels, daily / weekly quests, ghost race against your best time on a repeated route, ride summary share card.

## 8. Success measures (on-device, self-reported)
- Rides per week and active days per week go up after the release (compare the 4 weeks before vs after in the rider's own data).
- Share button used at least once per earned gold or platinum trophy.

## 9. Risks
- **Terrain data offline:** climb can't be computed without network. The climb stays empty and is retried later; climb trophies wait.
- **Weather snapshot missing:** weather trophies only count rides with a snapshot, so older rides can't earn them.
- **Native share plugin** adds `@capacitor/share` and `@capacitor/filesystem`; they must match Capacitor 9.

## Rollout notes (Phase 1, 2026-12-01)

- **Shipped:** 33 trophies in 8 families (`js/awards.js`), medal art (`js/medals.js`), trophy case and detail with a "series" row, share card (`js/awards-ui.js`), streak and personal records on Activity, 🔥 streak on the Today chip, ride-end celebration with confetti. Rides now save `climb` and `weather`; older rides get climb back-filled in the background.
- **Seen trophies:** on the first launch after the update, every trophy already earned is marked as seen silently, so old trophies don't flood the first celebration. They're all visible in Awards.
- **The celebration shows after every ride**, including auto-finished ones. For an auto-finished ride it waits until the app is next on screen.
- **Native share** uses `@capacitor/share` + `@capacitor/filesystem` (writes the PNG to the app cache, then opens the Android share sheet). Verified that both plugins are registered in the APK; not yet tried on a real phone. The web fallback (download) was tested in headless Chrome.
- **Test-environment note:** headless Chrome with software WebGL (SwiftShader) crashes the whole browser when the dark vector map and the trophy screens render together. UI screenshots were taken without WebGL (raster map fallback). It doesn't affect phones with a GPU, but watch for it if a low-end device misbehaves.
- **Deviation:** the plan said the map would be hidden under the full-screen Activity sheet. Only the rain animation is paused under it; hiding the WebGL map didn't change anything in testing.
- CI now skips the APK build for docs-only pushes.
