// Stop / go detection for auto-finishing and auto-starting rides. Pure logic (no DOM) so it can be tested in Node.
//
// Speed comes from the GPS Doppler speed when the device provides it (accurate
// even when standing still). Otherwise it's displacement over the last ~10 s,
// which isn't fooled by a few metres of position jitter.
// A bicycle is "moving" above MOVE_KMH. Below STOP_KMH (walking pace or
// standing) counts as stopped. The gap between the two avoids flip-flopping.
import { haversine } from './geo.js';

export const STOP_KMH = 6;
export const MOVE_KMH = 9;
export const STOP_QUIET_MS = 60000;   // stopped this long before the countdown even appears (traffic lights, short breaks)
export const STOP_GRACE_MS = 30000;   // then this countdown → ride ends (cut back to where the rider stopped)
export const START_CONFIRM_MS = 4000; // moving this long → new ride starts

export class MotionDetector {
  constructor() { this.reset(); }

  reset(state = 'moving') {
    this.state = state;        // 'moving' | 'stopping' | 'stopped'
    this.fixes = [];           // recent {lat, lon, t, kmh}
    this.stopDetectedAt = null;
    this.moveSince = null;
    this.kmh = null;
  }

  speedKmh(fix) {
    const recent = this.fixes;
    const dopplers = recent.slice(-3).map((f) => f.doppler).filter((v) => v != null);
    if (fix.doppler != null && dopplers.length) {
      const s = [...dopplers].sort((a, b) => a - b);
      return s[s.length >> 1]; // median of last 3 removes single spikes
    }
    const old = recent.find((f) => fix.t - f.t <= 12000 && fix.t - f.t >= 6000) ||
      (recent.length && fix.t - recent[0].t >= 3000 ? recent[0] : null);
    if (!old) return null;
    return (haversine([old.lat, old.lon], [fix.lat, fix.lon]) / ((fix.t - old.t) / 1000)) * 3.6;
  }

  // fix: {lat, lon, t, speed (m/s or null)}. recording: whether a ride is being recorded.
  // Returns one of: null | 'stopping' | 'resumed' | 'stopped' | 'started'
  update(fix, recording) {
    const f = { lat: fix.lat, lon: fix.lon, t: fix.t, doppler: fix.speed != null && fix.speed >= 0 ? fix.speed * 3.6 : null };
    this.fixes.push(f);
    while (this.fixes.length && f.t - this.fixes[0].t > 15000) this.fixes.shift();
    const kmh = this.speedKmh(f);
    this.kmh = kmh;
    if (kmh == null) return this.tick(f.t, recording);

    if (recording) {
      if (this.state === 'moving' && kmh < STOP_KMH) {
        this.state = 'stopping';
        this.stopDetectedAt = f.t;
        return 'stopping';
      }
      if (this.state === 'stopping' && kmh >= MOVE_KMH) {
        this.state = 'moving';
        this.stopDetectedAt = null;
        return 'resumed';
      }
      return this.tick(f.t, recording);
    }

    // waiting for the rider to set off again
    if (kmh >= MOVE_KMH) {
      if (this.moveSince == null) this.moveSince = f.t;
      if (f.t - this.moveSince >= START_CONFIRM_MS) {
        const since = this.moveSince;
        this.state = 'moving';
        this.moveSince = null;
        this.startedAt = since;
        return 'started';
      }
    } else if (kmh < STOP_KMH) this.moveSince = null;
    return null;
  }

  // Called from fixes and from a 1 s timer (no fixes arrive while standing still on some phones).
  tick(now, recording) {
    if (recording && this.state === 'stopping' && now - this.stopDetectedAt >= STOP_QUIET_MS + STOP_GRACE_MS) {
      this.state = 'stopped';
      return 'stopped';
    }
    return null;
  }

  // 0..1 progress of the auto-finish countdown
  countdown(now) {
    if (this.state !== 'stopping') return null;
    const held = now - this.stopDetectedAt - STOP_QUIET_MS;
    if (held < 0) return null; // the first minute of a stop shows nothing
    return Math.min(1, held / STOP_GRACE_MS);
  }

  // Fixes since the rider set off, to seed the new ride.
  fixesSince(t) { return this.fixes.filter((f) => f.t >= t); }
}
