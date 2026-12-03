// Awards engine: trophies, streaks, personal records. Pure (no DOM) so it runs in Node tests.
// Trophies are derived by replaying rides oldest → newest, so deleting a ride or importing a
// backup always yields a consistent result. A trophy's earned date = end of the ride that crossed it.
import { dayKey, dailyStats, ringValues } from './activity.js';

const T = (id, family, tier, name, threshold, desc) => ({ id, family, tier, name, threshold, desc });

export const FAMILIES = {
  distance: { name: 'Total distance', unit: 'km', emblem: 'road' },
  longride: { name: 'Long ride', unit: 'km', emblem: 'flag' },
  climb: { name: 'Climber', unit: 'm', emblem: 'mountain' },
  explore: { name: 'Explorer', unit: 'km', emblem: 'compass' },
  streak: { name: 'Streak', unit: 'days', emblem: 'flame' },
  rings: { name: 'Rings', unit: 'days', emblem: 'rings' },
  special: { name: 'Specials', unit: '', emblem: 'star' },
  weather: { name: 'Weather', unit: '', emblem: 'cloud' },
  team: { name: 'Team Spirit', unit: '', emblem: 'star', server: true },
};

export const TROPHIES = [
  T('dist-10', 'distance', 'bronze', 'First Steps', 10, 'Ride 10 km in total'),
  T('dist-50', 'distance', 'silver', 'Rolling', 50, 'Ride 50 km in total'),
  T('dist-100', 'distance', 'gold', 'Hundred Club', 100, 'Ride 100 km in total'),
  T('dist-250', 'distance', 'gold', 'Road Regular', 250, 'Ride 250 km in total'),
  T('dist-500', 'distance', 'platinum', 'Tehran → Isfahan', 500, 'Ride 500 km in total — about Tehran to Isfahan'),
  T('dist-1000', 'distance', 'platinum', 'There and Back', 1000, 'Ride 1,000 km in total — Tehran to Isfahan and back'),

  T('long-5', 'longride', 'bronze', 'Warm-up', 5, 'Ride 5 km in one ride'),
  T('long-20', 'longride', 'silver', 'Long Haul', 20, 'Ride 20 km in one ride'),
  T('long-50', 'longride', 'gold', 'Half Century', 50, 'Ride 50 km in one ride'),
  T('long-100', 'longride', 'platinum', 'Century', 100, 'Ride 100 km in one ride'),

  T('climb-435', 'climb', 'bronze', 'Milad Tower', 435, 'Climb 435 m in total — the height of Milad Tower'),
  T('climb-3964', 'climb', 'silver', 'Tochal', 3964, 'Climb 3,964 m in total — the summit of Tochal'),
  T('climb-5610', 'climb', 'gold', 'Damavand', 5610, 'Climb 5,610 m in total — the summit of Damavand'),
  T('climb-8849', 'climb', 'platinum', 'Everest', 8849, 'Climb 8,849 m in total — the height of Everest'),

  { ...T('explore-1', 'explore', 'bronze', 'Curious', 1, 'After your first 70 km, ride 1 km of streets you had never ridden'), after: 70 },
  T('explore-10', 'explore', 'silver', 'Pathfinder', 10, 'Ride 10 km of new streets'),
  T('explore-50', 'explore', 'gold', 'Cartographer', 50, 'Ride 50 km of new streets'),
  T('explore-100', 'explore', 'platinum', 'City Explorer', 100, 'Ride 100 km of new streets'),

  T('streak-3', 'streak', 'bronze', 'On a Roll', 3, 'Ride 3 days in a row'),
  T('streak-7', 'streak', 'silver', 'Full Week', 7, 'Ride 7 days in a row'),
  T('streak-14', 'streak', 'gold', 'Unstoppable', 14, 'Ride 14 days in a row'),
  T('streak-30', 'streak', 'platinum', 'Iron Habit', 30, 'Ride 30 days in a row'),

  T('rings-1', 'rings', 'bronze', 'Rings Closed', 1, 'Close all three rings in one day'),
  T('rings-7', 'rings', 'silver', 'Ring Master', 7, 'Close all three rings on 7 days'),
  T('rings-30', 'rings', 'gold', 'Ring Legend', 30, 'Close all three rings on 30 days'),

  T('rookie', 'special', 'special', 'Rookie', 1, 'Finish your first ride with Pedal (the intro)'),
  T('early-bird', 'special', 'special', 'Early Bird', 1, 'Ride 2 km or more, starting between 3:00 and 7:00'),
  T('night-owl', 'special', 'special', 'Night Owl', 1, 'Ride 2 km or more, starting between 22:00 and 3:00'),
  T('friday-4', 'special', 'special', 'Friday Rider', 4, 'Ride on 4 Fridays'),
  T('speedster', 'special', 'special', 'Speedster', 1, 'Ride 5 km or more at 20 km/h average'),

  T('rain-rider', 'weather', 'special', 'Rain Rider', 1, 'Ride while it is raining'),
  T('hot-day', 'weather', 'special', 'Hot Wheels', 1, 'Ride when it is 35 °C or hotter'),
  T('cold-day', 'weather', 'special', 'Ice Rider', 1, 'Ride when it is 3 °C or colder'),
  T('clean-air', 'weather', 'special', 'Fresh Air', 1, 'Ride when the air quality is good (AQI ≤ 50)'),

  // Team Spirit: earned on the server from celebrations (ids match server/src/social.js)
  T('cheer-10', 'team', 'bronze', 'Cheerleader', 10, 'Celebrate 10 friends’ badges'),
  T('cheer-50', 'team', 'silver', 'Cheer Captain', 50, 'Celebrate 50 friends’ badges'),
  T('cheer-200', 'team', 'gold', 'Hype Machine', 200, 'Celebrate 200 friends’ badges'),
  T('cheer-1000', 'team', 'platinum', 'Legendary Fan', 1000, 'Celebrate 1,000 friends’ badges'),
  T('crowd-10', 'team', 'bronze', 'Crowd Favourite', 10, 'Receive 10 celebrations'),
  T('crowd-50', 'team', 'silver', 'Fan Club', 50, 'Receive 50 celebrations'),
  T('crowd-200', 'team', 'gold', 'Superstar', 200, 'Receive 200 celebrations'),
  T('crowd-1000', 'team', 'platinum', 'Icon', 1000, 'Receive 1,000 celebrations'),
  T('lightning-25', 'team', 'special', 'Lightning Fan', 25, 'Be the first to celebrate 25 times'),
  T('hype-10', 'team', 'special', 'Hype Squad', 10, 'Get 10 celebrations on one badge'),
  T('goodfriend-7', 'team', 'special', 'Good Friend', 7, 'Celebrate friends 7 days in a row'),
  T('rally-5', 'team', 'special', 'Rally', 5, 'Celebrate 5 badges in one combo'),
];

export const TROPHY_BY_ID = Object.fromEntries(TROPHIES.map((t) => [t.id, t]));

const CURIOUS_AFTER_KM = 70;
const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]);
const prevDay = (k) => { const [y, m, d] = k.split('-').map(Number); return dayKey(new Date(y, m - 1, d - 1).getTime()); };

// Main entry. rides: saved rides; segments: Map key→{len}; goals: Activity goals.
// Returns { earned: [{id, at, rideId}], progress: {family: value}, streak: {current, best}, records, byId }
// social = { trophies: [{id, earnedAt}], progress: {trophyId: {value}} } from the server (Team Spirit)
export function computeAwards(rides, segments, goals, now = Date.now(), social = null) {
  const sorted = [...rides].filter((r) => r.end).sort((a, b) => a.start - b.start);
  const earned = new Map(); // id -> {id, at, rideId}
  const give = (id, ride) => { if (!earned.has(id)) earned.set(id, { id, at: ride.end, rideId: ride.id }); };

  const seen = new Set();
  const dayKm = new Map();
  let totalKm = 0, totalClimb = 0, newKm = 0, curiousKm = 0, fridays = new Set(), ringDays = new Set();
  let streak = 0, best = 0, lastDay = null;
  const records = { longest: null, fastest: null, climb: null, explore: null };
  const days = dailyStats(rides, segments); // per-day ring stats (whole day)

  for (const r of sorted) {
    const km = (r.distance || 0) / 1000;
    const hours = (r.duration || 0) / 3600000;
    const avg = hours > 0 ? km / hours : 0;
    const start = new Date(r.start);
    const k = dayKey(r.start);

    const kmBefore = totalKm;
    totalKm += km;
    for (const t of TROPHIES.filter((t) => t.family === 'distance')) if (totalKm >= t.threshold) give(t.id, r);
    for (const t of TROPHIES.filter((t) => t.family === 'longride')) if (km >= t.threshold) give(t.id, r);

    if (r.climb != null) {
      totalClimb += r.climb;
      for (const t of TROPHIES.filter((t) => t.family === 'climb')) if (totalClimb >= t.threshold) give(t.id, r);
    }

    let rideNew = 0;
    for (const p of Object.keys(r.pieces || {})) {
      if (seen.has(p)) continue;
      seen.add(p);
      rideNew += (segments.get(p)?.len || 0) / 1000;
    }
    newKm += rideNew;
    // Curious only counts new streets from rides started after the first 70 km
    if (kmBefore >= CURIOUS_AFTER_KM) curiousKm += rideNew;
    for (const t of TROPHIES.filter((t) => t.family === 'explore'))
      if ((t.after ? curiousKm : newKm) >= t.threshold) give(t.id, r);

    // streak: a ride day = at least 1 km ridden that day
    dayKm.set(k, (dayKm.get(k) || 0) + km);
    if (dayKm.get(k) >= 1 && lastDay !== k) {
      streak = lastDay && prevDay(k) === lastDay ? streak + 1 : 1;
      lastDay = k;
      best = Math.max(best, streak);
      for (const t of TROPHIES.filter((t) => t.family === 'streak')) if (streak >= t.threshold) give(t.id, r);
    }

    // rings: judged on the whole day's totals, at the day's last ride
    const d = days.get(k);
    if (d && d.rides[d.rides.length - 1] === r && ringValues(d, goals).every((v) => v >= 1)) {
      ringDays.add(k);
      for (const t of TROPHIES.filter((t) => t.family === 'rings')) if (ringDays.size >= t.threshold) give(t.id, r);
    }

    const hr = start.getHours();
    if (km >= 2 && hr >= 3 && hr < 7) give('early-bird', r); // 03:00–06:59
    if (km >= 2 && (hr >= 22 || hr < 3)) give('night-owl', r); // 22:00–02:59
    if (start.getDay() === 5) { fridays.add(k); if (fridays.size >= 4) give('friday-4', r); }
    if (km >= 5 && avg >= 20) give('speedster', r);

    const w = r.weather;
    if (w) {
      if (RAIN_CODES.has(w.code)) give('rain-rider', r);
      if (w.temp != null && w.temp >= 35) give('hot-day', r);
      if (w.temp != null && w.temp <= 3) give('cold-day', r);
      if (w.aqi != null && w.aqi <= 50) give('clean-air', r);
    }

    // personal records (+ which ride set them)
    const rec = (key, value, ok = true) => {
      if (!ok || value == null || value <= 0) return;
      if (!records[key] || value > records[key].value) records[key] = { value, rideId: r.id, at: r.end };
    };
    rec('longest', km);
    rec('fastest', avg, km >= 2);
    rec('climb', r.climb);
    rec('explore', rideNew);
  }

  // a streak is "current" only if the last ride day is today or yesterday
  const today = dayKey(now);
  const current = lastDay && (lastDay === today || lastDay === prevDay(today)) ? streak : 0;

  const progress = {
    distance: totalKm, longride: records.longest?.value || 0, climb: totalClimb, explore: newKm,
    streak: best, rings: ringDays.size, 'friday-4': fridays.size, 'explore-1': curiousKm,
  };
  for (const t of social?.trophies || []) if (TROPHY_BY_ID[t.id] && !earned.has(t.id)) earned.set(t.id, { id: t.id, at: t.earnedAt, rideId: null });
  for (const [id, p] of Object.entries(social?.progress || {})) progress[id] = p.value;
  return { earned: [...earned.values()].sort((a, b) => a.at - b.at), byId: Object.fromEntries(earned), progress, streak: { current, best }, records };
}

// Progress toward a (locked) trophy: {value, target, frac}
export function trophyProgress(t, result) {
  const value = t.family === 'special' || t.family === 'weather'
    ? (t.id === 'friday-4' ? result.progress['friday-4'] : 0)
    : result.progress[t.id] ?? result.progress[t.family] ?? 0;
  // still before the unlock distance: progress = km ridden toward it
  if (t.after && (result.progress.distance || 0) < t.after) {
    const v = result.progress.distance || 0;
    return { value: v, target: t.after, frac: Math.min(1, v / t.after), gate: true };
  }
  return { value, target: t.threshold, frac: Math.min(1, value / t.threshold) };
}

// Trophies newly earned compared to a "seen" id list.
export const newTrophies = (result, seenIds) => result.earned.filter((e) => !seenIds.includes(e.id));
