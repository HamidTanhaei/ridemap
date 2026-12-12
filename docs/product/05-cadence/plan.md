# 05 — Smartphone cadence (phone in trouser pocket)

**Status:** Phase 1 (sensor data collection) built 2026-12-12. Phase 2 (algorithm) starts once real labelled sessions exist. Phase 3 (live cadence) after validation.
Source: Hamid's PRD "Smartphone Cadence Tracking" (pasted in chat 2026-12-12).

## Phase 1 — what was built

**Native recorder (Android)** — `android/.../SensorRecorderService.java` + `SensorRecorderPlugin.java` (Capacitor plugin `SensorRecorder`):
- Foreground service (keeps recording with the screen off / phone in pocket), partial wake lock, own HandlerThread.
- `TYPE_GYROSCOPE` (rad/s) and `TYPE_ACCELEROMETER` (m/s², includes gravity) at 20 000 µs (50 Hz target). No resampling, no sync between sensors.
- Every sample keeps its own monotonic `event.timestamp` → `tMs` = ms since session start (elapsedRealtime base, 3 decimals).
- Samples are written to 10-second batch files (`files/sensorlab/<session>/batch-<n>.csv`, atomic rename) — kept until the server acknowledges them.
- `meta.json` per session: device manufacturer/model, Android version, sensor name/vendor/resolution/range/minDelay, units, wall-clock start, monotonic start.
- Service type `health` (Android 14+: FOREGROUND_SERVICE_HEALTH + HIGH_SAMPLING_RATE_SENSORS), falls back to `location`.

**Browser fallback** (`js/sensorlab.js`): DeviceMotionEvent (foreground only; rotationRate converted deg/s → rad/s), same batches in IndexedDB — used for desktop testing and e2e.

**Upload** (`js/sensorlab.js`): every 5 s while open, on stop, on reconnect. Batch body = `{sessionId, batchIndex, encoding:'gzip-json', data}` where `data` is gzip of the PRD payload `{sessionId, batchIndex, samples:[{tMs, sensor, x, y, z}]}`. Server dedupes on (session, batchIndex); the local file is deleted only after a 200.

**Server** (`server/src/sensorlab.js`, migration `006_sensorlab.sql`, tables hash-partitioned by user_id):
- `POST /v1/sensor/sessions` (idempotent create with metadata), `PATCH /v1/sensor/sessions/:id` (end time, labels, orientation, notes, counted revolutions, reference cadence data),
- `PUT /v1/sensor/sessions/:id/batches/:index`, `GET /v1/sensor/sessions`, `GET /v1/sensor/sessions/:id` (with quality stats: samples, mean/median rate per sensor, gaps > 3× median interval, missing batch indexes),
- `GET /v1/sensor/sessions/:id/export?format=csv|json`, `DELETE /v1/sensor/sessions/:id`. Owner-only; auth required.

**App UI** — Activity → footer "Cadence lab (experimental)": labels (stationary, coasting, walking, steady, changing cadence, uphill, downhill, rough road), phone position, Start/Stop, live gyro/accel Hz and upload queue; after stop: counted complete revolutions, notes, optional reference cadence CSV; sessions list with quality stats, export (share CSV/JSON), delete.

## Acceptance (Phase 1)
- A finished session can be fetched from the server with timestamps and all 6 channels ✓ (server test + e2e).
- Offline / interrupted uploads lose nothing: batches stay on the phone until acknowledged; duplicates are ignored ✓ (tests).
- Missing samples and rate variation are measurable: per-sensor rate, gaps, missing batch indexes ✓.
- Not verified yet: real-device rates, screen-off recording on Hamid's phone, battery drain.

## Next
- Phase 2: pull labelled sessions via the export endpoint, analyse offline (filtering, dominant axis/PCA, autocorrelation, FFT, peak detection), hold-out validation, ≤5 % count error target.
- Phase 3: on-device engine, live RPM/avg/max/revolutions, stop → 0, "sensor unavailable" ≠ 0, cadence summary on rides.
