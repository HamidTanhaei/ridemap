// Simulate: ride 60 s at 18 km/h, stop 40 s (GPS jitter), ride 60 s again.
import { MotionDetector } from '../js/motion.js';
const m = new MotionDetector();
let lat = 35.7, lon = 51.4, t = 0, rec = true, events = [];
const step = (kmh, jitter, doppler) => {
  t += 1000;
  lat += (kmh / 3.6) / 111000;
  const fix = { lat: lat + (Math.random() - 0.5) * jitter * 1e-5, lon, t, speed: doppler ? kmh / 3.6 + Math.random() * 0.3 : null };
  const ev = m.update(fix, rec) || m.tick(t, rec);
  if (ev) {
    events.push(`${t / 1000}s ${ev}`);
    if (ev === 'stopped') rec = false;
    if (ev === 'started') rec = true;
  }
};
for (const doppler of [true, false]) {
  m.reset('moving'); rec = true; events = []; t = 0;
  for (let i = 0; i < 60; i++) step(18, 0.5, doppler);
  for (let i = 0; i < 50; i++) step(0, 4, doppler);   // stop at a light (50 s): no countdown, no end
  if (m.countdown(t) !== null) throw new Error('countdown must stay hidden during the first minute of a stop');
  for (let i = 0; i < 20; i++) step(18, 0.5, doppler);
  for (let i = 0; i < 70; i++) step(0, 4, doppler);   // 70 s stopped: countdown visible, ride still on
  if (!(m.countdown(t) > 0) || !rec) throw new Error('countdown should be running after 1 min stopped');
  for (let i = 0; i < 30; i++) step(0, 4, doppler);   // → ride ends at ~90 s
  for (let i = 0; i < 30; i++) step(4.5, 2, doppler); // walking the bike → still stopped
  for (let i = 0; i < 30; i++) step(18, 0.5, doppler); // ride again → new ride
  console.log(doppler ? 'doppler' : 'no-doppler', events.join(' | '));
}
if (!events.some((e) => e.includes('stopped'))) throw new Error('ride never auto-ended');
console.log('motion tests passed');
