# Cadence — phase 2 analysis (first pass, 2026-12-12)

## Data
- 14 sessions from Hamid's Samsung Galaxy A15 (SM-A155F), 12 analysed ("Wrong" / "Wrong data" skipped).
- **The A15 has no gyroscope** → accelerometer only (LIS2DLC12). Rate is a clean 50.0 Hz, no gaps (p95 interval 20 ms), and recording worked in the background (foreground service type `health`).
- Pocket positions: front screen-in / screen-out / upside-down, back; both legs. Special sessions: bumped road, rounding, standing pedalling, long different roads (with deliberate no-pedalling stretches).
- Ground truth: 2 sessions with counted revolutions (64, 63), both front pocket screen-in.

## Algorithm (candidate)
`tools/cadence/cadence_lib.py` → `windows()` + `count()`:
1. Resample to a 50 Hz grid; 6 s windows every 1 s.
2. Per window: remove the mean, band-pass 0.23–4 Hz, project onto the dominant axis (PCA) — works for any phone orientation.
3. Autocorrelation; the strongest peak at a lag of 0.4–3 s (20–150 rpm) gives the revolution period. One thigh cycle = one crank revolution.
4. **Pedalling** = periodicity ≥ 0.5 and signal ≥ 0.8 m/s². Otherwise not pedalling (coasting / stopped / handling the phone) → cadence 0.
5. Revolutions = sum of the window frequencies over pedalling seconds; RPM = 60 × frequency.

## Results
| Session | Counted | Estimated | Error |
|---|---|---|---|
| Normal straight (front, screen-in, right) | 64 | 62 | −3.1 % |
| front, screen-in, left | 63 | 64–65 | +1.6 to +3.2 % |

Both within the 5 % target. **Caveat:** only two labelled rides, same pocket position, same route shape; no separate hold-out ride exists yet, so this is not a validated result.

Unlabelled, plausibility only:
- Front pocket (all orientations, both legs): clean, continuous detection at 41–54 rpm average.
- Upside-down and screen-out: same quality as screen-in → orientation is handled by PCA.
- Long different roads: the deliberate no-pedalling stretches show up as gaps (periodicity drops while vibration stays) — periodicity, not shaking, is what separates pedalling from coasting on a rough road. Stop detection delay ≈ 3 s (half a window).
- Bumped road / standing: fragmented detection (bumps break the periodicity) → undercount likely.
- **Back pocket: unreliable** — patchy, and it often locks onto the half-cycle (≈ 2× rpm). A 2.5 Hz low-pass fixes back-right but costs ~7 % on the labelled front-pocket rides; not adopted.
- A "fundamental guard" (prefer 2× lag when its correlation is high) halved front-pocket counts → rejected.

## Next data needed
- More counted rides (different speeds, a hill, bumpy road, back pocket), ideally with a cadence sensor for second-by-second RPM.
- Coasting-only and walking-only sessions to measure false detections.
