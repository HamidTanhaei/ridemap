# 03 · Interactive intro ("the movie") with Pedal

**Status:** shipped in v1.0.40 (2026-12-03)

## 1. Problem
New riders open RideMap to a dark map and a Start button. They don't learn that streets light up, that rings and streaks exist, or that 45 badges are waiting, so many never come back after the first try.

## 2. Goal
A short interactive story that teaches the app **by doing**, and makes the user want to ride.
- It is not a slider. Each step dims the screen except one real control, Pedal the guide explains it, and the user taps the real control to continue.
- The first run takes about 90 seconds. Skip is always available, and the intro can be replayed from Activity.
- Every new user leaves the intro holding a badge ("Rookie"), with the real Start button glowing.
- Non-goals for now: voice-over, video files, Persian copy (strings live in one table so they can be translated later).

## 3. The guide: Pedal
- A cartoon cyclist (lime helmet, orange jersey), painted with Gemini.
- Five poses: wave, point, cheer, ride, think. Files are `mascot/*.webp`.
- He talks in a speech bubble with typewriter text. He slides in from the side of the screen away from the spotlight.

## 4. Story (first run)
| # | Scene | Spotlight / action | Pedal says (gist) |
|---|---|---|---|
| 1 | Opening shot | The map zooms out over Tehran, then flies to the user (or Tehran centre). Tap **Next**. | "This city has 30,000 streets. You've ridden… none. Yet." |
| 2 | The mission | A ghost rider draws a glowing line. Tap **Next**. | "Every street you ride lights up. Ride it again and it glows brighter." |
| 3 | Tap Start | Spotlight on **Start ride**; the user must tap it. That starts a **demo ride**, not real GPS: a ~8 s ride with km/time counting and the line drawing. | "Let's try one. Tap Start!" |
| 4 | Finish | Spotlight on the demo **Finish**; the user taps it. | "Great ride! Tap Finish." |
| 5 | First badge | A full-screen badge reveal: the **Rookie** badge with confetti and Pedal cheering. | "Your first badge! 44 more are hiding in Tehran." |
| 6 | Rings | Spotlight on the **Today** pill; the user taps it and Activity opens. Then spotlight on the rings, tap **Next**. | "Close all 3 rings every day. Don't break the chain 🔥" |
| 7 | Goals | Spotlight on **Change goals**, tap **Next**. | "Too easy? Too hard? Set your own goals here." |
| 8 | Trophies | Spotlight on the Awards strip; the user taps **"N of 45"** and the grid opens. Tap **Next**. | "Some only appear at night… or in the rain." |
| 9 | Back to the map | Spotlight on **Close**; the user taps it. | — |
| 10 | Tools | Spotlight on Measure, tap **Next**; then the weather strip, tap **Next**. | "Plan a route and see the climb." / "Check the air before you go." |
| 11 | Ending | The camera pulls back and the real Start button glows. Tap **Let's ride**. | "Your first real ride is waiting. Come back after and I'll show you what you painted." |

The demo ride and its line are drawn on a separate layer and removed at the end; no ride is saved. The only things kept are the Rookie badge and an "intro done" flag.

## 5. Sequel episodes
- **E2 · After the first real ride:** when the ride celebration closes, Pedal cheers: "Scene 2: you painted X km of Tehran!" One step, with a spotlight on the Today pill.
- **E3 · After 3 rides (Friends):** the next time the app opens on the map, Pedal opens Activity, spotlights the Friends card ("Ride with friends: celebrate badges, earn Kudos"), and offers **Create profile** or **Later**. Skipped if the user already has a profile.
- **Comeback nudge:** after the intro and after every ride, a local notification is scheduled for tomorrow at 18:00: "Your streak is waiting — 2 km closes your Distance ring." Each new ride re-schedules it. Native app only.

## 6. Rules
- **Auto-start:** once, on first launch (for existing users too, after this update), only when the user is not recording, measuring or celebrating.
- **Skip:** stops the intro and still marks it done. Replay from Activity → footer → "Replay intro".
- **Blocking:** while a step waits for a tap, taps outside the spotlight are blocked; the hole passes taps to the real control. Passive steps have a **Next** button.
- **Safe areas:** the bubble and buttons stay clear of the status bar and the on-screen keys.

## 7. Technical design
- `js/tour.js`: a generic engine. It runs `run(steps, opts)`, where each step is `{ target?: selector | () => el, pose, text, wait: 'click' | 'next', before?, after?, padding?, shape }`.
  - Spotlight: an SVG overlay with a mask hole and a pulsing ring.
  - Four blocker panels around the hole; taps inside the hole reach the real element.
  - The step resolves on a capture-phase click listener on the target.
  - The bubble has a typewriter effect and the mascot image, and is positioned above or below the hole.
  - Skip is shown at the top. Esc and the Android back button also skip.
- `js/intro.js`: the scene scripts (first run, E2, E3) plus the demo ride (a Leaflet polyline and a fake HUD reusing the rec-panel look).
- App hooks (`window.ridemap.intro`): `map`, `openActivity`, `openView`, `closeSheet`, `isBusy`, `awardsRefresh`, `notify`.
- Rookie badge: the trophy `rookie` (family special) is given by `computeAwards` when `introAt` is set; the date is stored in localStorage `ridemap-intro`.
- State in localStorage `ridemap-intro`: `{ doneAt, e2At, e3At, rookieAt }`.

## 8. Success
- The intro is completed or skipped on 100% of first launches; no crash leaves the screen blocked (Skip always works).
- Headless e2e: run through all scenes by tapping the real targets, with a screenshot of each scene.
