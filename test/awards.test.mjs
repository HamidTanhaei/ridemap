// Node tests for the awards engine: node test/awards.test.mjs
import assert from 'node:assert/strict';
import { computeAwards, trophyProgress, TROPHY_BY_ID, newTrophies, TROPHIES } from '../js/awards.js';

const goals = { km: 10, min: 30, newKm: 1 };
const H = 3600000;
// local-time date helper
const at = (y, m, d, h = 9) => new Date(y, m - 1, d, h).getTime();
let n = 0;
const ride = (start, km, minutes, extra = {}) => {
  const id = 'r' + (++n);
  return { id, start, end: start + minutes * 60000, distance: km * 1000, duration: minutes * 60000, points: [], pieces: {}, ...extra };
};

// segments: 1 km pieces so new-street km is easy to control
const segments = new Map();
for (let i = 0; i < 200; i++) segments.set('p' + i, { len: 1000 });
const pieces = (from, count) => Object.fromEntries(Array.from({ length: count }, (_, i) => ['p' + (from + i), 1]));

// --- distance + long ride + earned date
{
  const rides = [ride(at(2026, 11, 1), 4, 20), ride(at(2026, 11, 2), 7, 30), ride(at(2026, 11, 5), 22, 70)];
  const r = computeAwards(rides, segments, goals, at(2026, 11, 5, 20));
  assert.ok(r.byId['dist-10'], 'dist-10 earned');
  assert.equal(r.byId['dist-10'].rideId, rides[1].id, 'earned on the ride that crossed 10 km');
  assert.ok(r.byId['long-20'] && r.byId['long-5'], 'long-ride tiers');
  assert.ok(!r.byId['long-50']);
  assert.equal(Math.round(r.progress.distance), 33);
  const p = trophyProgress(TROPHY_BY_ID['dist-50'], r);
  assert.equal(Math.round(p.value), 33); assert.equal(p.target, 50);
}

// --- streaks: 3 days in a row, gap, 2 days → best 3, current depends on "now"
{
  const rides = [1, 2, 3, 6, 7].map((d) => ride(at(2026, 11, d), 2, 15));
  const r = computeAwards(rides, segments, goals, at(2026, 11, 7, 20));
  assert.equal(r.streak.best, 3);
  assert.equal(r.streak.current, 2);
  assert.ok(r.byId['streak-3']);
  const later = computeAwards(rides, segments, goals, at(2026, 11, 10, 20));
  assert.equal(later.streak.current, 0, 'streak lapses after a missed day');
  // a 0.5 km "ride" does not count as a ride day
  const short = [ride(at(2026, 11, 1), 2, 10), ride(at(2026, 11, 2), 0.5, 5), ride(at(2026, 11, 3), 2, 10)];
  assert.equal(computeAwards(short, segments, goals).streak.best, 1);
}

// --- climb, explore, records, specials, weather
{
  const rides = [
    ride(at(2026, 11, 1, 6), 6, 15, { climb: 300, pieces: pieces(0, 3), weather: { code: 61, temp: 8, aqi: 40 } }), // early, rain, clean air, speedster (24 km/h)
    ride(at(2026, 11, 2, 23), 3, 20, { climb: 200, pieces: pieces(2, 9) }), // night owl, 8 new km (p2 already seen)
  ];
  const r = computeAwards(rides, segments, goals);
  for (const id of ['early-bird', 'night-owl', 'speedster', 'rain-rider', 'clean-air', 'climb-435', 'explore-10']) assert.ok(r.byId[id], id);
  assert.ok(!r.byId['hot-day'] && !r.byId['cold-day']);
  assert.equal(r.byId['climb-435'].rideId, rides[1].id);
  assert.equal(Math.round(r.progress.explore), 11);
  assert.equal(r.records.longest.rideId, rides[0].id);
  assert.equal(r.records.explore.value, 8);
  assert.equal(Math.round(r.records.fastest.value), 24);
}

// --- rings: day needs 10 km, 30 min, 1 km new streets
{
  const rides = [ride(at(2026, 11, 1, 8), 6, 20, { pieces: pieces(50, 1) }), ride(at(2026, 11, 1, 18), 5, 15)];
  const r = computeAwards(rides, segments, goals);
  assert.ok(r.byId['rings-1'], 'rings closed by the day total');
  assert.equal(r.byId['rings-1'].rideId, rides[1].id);
  assert.ok(!computeAwards([rides[0]], segments, goals).byId['rings-1']);
}

// --- deleting a ride recomputes; newTrophies diff
{
  const a = ride(at(2026, 11, 1), 12, 40);
  assert.ok(computeAwards([a], segments, goals).byId['dist-10']);
  assert.ok(!computeAwards([], segments, goals).byId['dist-10']);
  const res = computeAwards([a], segments, goals);
  const fresh = newTrophies(res, ['long-5']).map((e) => e.id);
  assert.ok(fresh.includes('dist-10') && !fresh.includes('long-5'));
}

// --- Friday rider (Friday = getDay() 5)
{
  const fridays = [];
  for (let d = 1; d <= 31 && fridays.length < 4; d++) if (new Date(2026, 9, d).getDay() === 5) fridays.push(ride(at(2026, 10, d), 2, 10));
  assert.ok(computeAwards(fridays, segments, goals).byId['friday-4']);
  assert.ok(!computeAwards(fridays.slice(0, 3), segments, goals).byId['friday-4']);
}

// --- Curious only after the first 70 km
{
  const early = [ride(at(2026, 10, 1), 40, 100, { pieces: pieces(100, 5) }), ride(at(2026, 10, 2), 35, 90, { pieces: pieces(110, 5) })];
  let r = computeAwards(early, segments, goals);
  assert.ok(!r.byId['explore-1'], 'no Curious before 70 km');
  assert.ok(r.byId['explore-10'], 'other explore trophies unchanged');
  const p0 = trophyProgress(TROPHY_BY_ID['explore-1'], computeAwards([early[0]], segments, goals));
  assert.ok(p0.gate && p0.target === 70 && p0.value === 40);
  const old = ride(at(2026, 10, 3), 3, 10, { pieces: pieces(100, 3) }); // only already-ridden streets
  assert.ok(!computeAwards([...early, old], segments, goals).byId['explore-1']);
  const fresh = ride(at(2026, 10, 4), 3, 10, { pieces: pieces(130, 2) });
  r = computeAwards([...early, old, fresh], segments, goals);
  assert.equal(r.byId['explore-1']?.rideId, fresh.id, 'Curious on first new streets after 70 km');
}

// --- 1 am is night owl, not early bird; 3 am is early bird
{
  let r = computeAwards([ride(at(2026, 9, 1, 1), 3, 15)], segments, goals);
  assert.ok(!r.byId['early-bird'] && r.byId['night-owl'], '1 am');
  r = computeAwards([ride(at(2026, 9, 1, 3), 3, 15)], segments, goals);
  assert.ok(!computeAwards([ride(at(2026, 9, 1, 5), 1.5, 10)], segments, goals).byId['early-bird'], 'needs 2 km');
  assert.ok(!computeAwards([ride(at(2026, 9, 1, 23), 1.9, 10)], segments, goals).byId['night-owl'], 'needs 2 km');
  assert.ok(r.byId['early-bird'] && !r.byId['night-owl'], '3 am');
}

console.log('awards tests passed');

// every family renders in the Awards grid (regression: Team Spirit had no ribbon colour)
{
  const ui = await import('../js/awards-ui.js');
  const res = computeAwards([], new Map(), { km: 10, min: 30, newKm: 1 }, Date.now(), { trophies: [{ id: 'rookie', earnedAt: Date.now() }, { id: 'cheer-10', earnedAt: Date.now() }] });
  ui.awardsGridHTML(res); ui.awardsHomeHTML(res);
  for (const t of TROPHIES) ui.trophyDetailHTML?.(t.id, res);
  console.log('awards UI renders all families');
}
