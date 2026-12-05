// Generic challenge engine (pure; unit-tested). A challenge is a RULE — what to measure, how to combine rides,
// which rides count and how to rank — so new kinds of challenge are new presets, not new code.
//   rule = { metric, aggregate, goal, target?, filters?: { min_ride_m, max_avg_kmh, hours: [from, to), weekdays: [0-6] }, team? }
//   metric:    distance_m | moving_s | climb_m | new_m | rides | ride_days | avg_kmh
//   aggregate: sum | count | days | max | best_ride
//   goal:      reach_target (race to the target) | most (highest total by the deadline) | best (best single ride)
const TEHRAN_MS = 3.5 * 3600_000; // Iran has no DST since 2022
const tehranDay = (t) => new Date(t + TEHRAN_MS).toISOString().slice(0, 10);
const tehranHour = (t) => new Date(t + TEHRAN_MS).getUTCHours();
const tehranWeekday = (t) => new Date(t + TEHRAN_MS).getUTCDay(); // 0 = Sunday … 6 = Saturday

export const UNITS = { distance_m: 'km', moving_s: 'h', climb_m: 'm', new_m: 'km', rides: 'rides', ride_days: 'days', avg_kmh: 'km/h' };
// value in rule units → friendly number
export const display = (metric, v) => (metric === 'distance_m' || metric === 'new_m' ? v / 1000 : metric === 'moving_s' ? v / 3600 : v);

export const PRESETS = [
  { id: 'km-target', name: 'Distance race', blurb: 'First to ride the distance wins', icon: 'bike',
    rule: { metric: 'distance_m', aggregate: 'sum', goal: 'reach_target', target: 20000 }, title: (r) => `Ride ${r.target / 1000} km`, days: 7, edit: 'km' },
  { id: 'km-most', name: 'Most kilometres', blurb: 'Whoever rides the most by the deadline', icon: 'road',
    rule: { metric: 'distance_m', aggregate: 'sum', goal: 'most' }, title: () => 'Most km', days: 7 },
  { id: 'days-target', name: 'Ride days', blurb: 'Ride on different days — consistency wins', icon: 'calendar',
    rule: { metric: 'ride_days', aggregate: 'days', goal: 'reach_target', target: 5, filters: { min_ride_m: 1000 } }, title: (r) => `Ride on ${r.target} days`, days: 7, edit: 'days' },
  { id: 'climb-target', name: 'Climb', blurb: 'Gain the height first', icon: 'mountain',
    rule: { metric: 'climb_m', aggregate: 'sum', goal: 'reach_target', target: 500 }, title: (r) => `Climb ${r.target} m`, days: 14, edit: 'm' },
  { id: 'fastest', name: 'Fastest ride', blurb: 'Best average speed on a ride of at least the distance', icon: 'power',
    rule: { metric: 'avg_kmh', aggregate: 'best_ride', goal: 'best', filters: { min_ride_m: 10000 } }, title: (r) => `Fastest ${r.filters.min_ride_m / 1000} km`, days: 7, edit: 'minkm' },
  { id: 'longest', name: 'Longest ride', blurb: 'The longest single ride wins', icon: 'trophy',
    rule: { metric: 'distance_m', aggregate: 'max', goal: 'best' }, title: () => 'Longest ride', days: 7 },
  { id: 'explore', name: 'Explorer', blurb: 'Ride streets you have never ridden', icon: 'compass',
    rule: { metric: 'new_m', aggregate: 'sum', goal: 'reach_target', target: 5000 }, title: (r) => `Explore ${r.target / 1000} km of new streets`, days: 14, edit: 'km' },
  { id: 'early-bird', name: 'Early birds', blurb: 'Most rides started 5–9 am', icon: 'sun',
    rule: { metric: 'rides', aggregate: 'count', goal: 'most', filters: { hours: [5, 9], min_ride_m: 2000 } }, title: () => 'Early-bird week', days: 7 },
  { id: 'team-km', name: 'Team goal', blurb: 'Everyone’s km add up to one shared goal', icon: 'people',
    rule: { metric: 'distance_m', aggregate: 'sum', goal: 'reach_target', target: 300000, team: true }, title: (r) => `${r.target / 1000} km together`, days: 14, edit: 'km' },
];
export const PRESET_BY_ID = Object.fromEntries(PRESETS.map((p) => [p.id, p]));

// build a validated rule from a preset + the creator's numbers (in friendly units)
export function ruleFromPreset(presetId, { target, minKm } = {}) {
  const p = PRESET_BY_ID[presetId];
  if (!p) return null;
  const rule = JSON.parse(JSON.stringify(p.rule));
  if (target != null && rule.target != null) {
    const n = Number(target);
    if (!Number.isFinite(n) || n <= 0) return null;
    rule.target = p.edit === 'km' ? Math.round(Math.min(n, 100000) * 1000) : Math.round(Math.min(n, p.edit === 'days' ? 366 : 100000));
  }
  if (minKm != null && rule.filters?.min_ride_m != null) {
    const n = Number(minKm);
    if (!Number.isFinite(n) || n <= 0 || n > 500) return null;
    rule.filters.min_ride_m = Math.round(n * 1000);
  }
  return rule;
}

// rides: [{ id, start (ms), end (ms), distance_m, moving_s, climb_m, new_m, avg_kmh, flagged }]
function qualifying(rule, rides, { startsAt, endsAt, joinedAt }) {
  // joining on the first day still counts that day's rides; joining later counts rides from then on
  const from = joinedAt <= startsAt + 86400_000 ? startsAt : joinedAt;
  const f = rule.filters || {}, maxAvg = f.max_avg_kmh ?? 45;
  return rides.filter((r) => !r.flagged && r.start >= from && r.start < endsAt
    && (r.distance_m || 0) >= (f.min_ride_m || 0) && (r.avg_kmh || 0) <= maxAvg
    && (!f.hours || (tehranHour(r.start) >= f.hours[0] && tehranHour(r.start) < f.hours[1]))
    && (!f.weekdays || f.weekdays.includes(tehranWeekday(r.start))))
    .sort((a, b) => a.start - b.start);
}

const metricOf = (metric, r) => (metric === 'rides' ? 1 : Number(r[metric]) || 0);

export function evaluate(rule, rides, window) {
  const list = qualifying(rule, rides, window);
  let value = 0, finishedAt = null, counted = [];
  const days = new Set();
  for (const r of list) {
    if (rule.aggregate === 'sum' || rule.aggregate === 'count') value += metricOf(rule.metric, r);
    else if (rule.aggregate === 'days') { days.add(tehranDay(r.start)); value = days.size; }
    else if (rule.aggregate === 'max' || rule.aggregate === 'best_ride') {
      const v = metricOf(rule.metric, r);
      if (v > value) { value = v; counted = [r]; }
      continue;
    }
    if (finishedAt == null) counted.push(r);
    if (rule.goal === 'reach_target' && rule.target && finishedAt == null && value >= rule.target) finishedAt = r.end;
  }
  if (rule.goal === 'reach_target' && finishedAt != null) value = Math.max(value, 0);
  const ridingS = counted.reduce((s, r) => s + (r.moving_s || 0), 0);
  const distanceM = counted.reduce((s, r) => s + (r.distance_m || 0), 0);
  return { value, finishedAt, ridingS, distanceM, avgKmh: ridingS ? Math.round((distanceM / 1000 / (ridingS / 3600)) * 10) / 10 : null, rideIds: counted.map((r) => r.id) };
}

// ranks: reach_target → finishers by finish time, then the rest by value; most/best → by value (earlier finish breaks ties)
export function rank(entries, rule) {
  const sorted = [...entries].sort((a, b) => {
    if (rule.goal === 'reach_target') {
      if (a.finishedAt && b.finishedAt) return a.finishedAt - b.finishedAt;
      if (a.finishedAt || b.finishedAt) return a.finishedAt ? -1 : 1;
    }
    return (b.value - a.value) || ((a.lastAt || 0) - (b.lastAt || 0));
  });
  let prev = null;
  sorted.forEach((e, i) => {
    const tie = prev && rule.goal !== 'reach_target' && e.value === prev.value && e.value > 0;
    e.rank = e.value > 0 || e.finishedAt ? (tie ? prev.rank : i + 1) : null;
    prev = e;
  });
  return sorted;
}

// team goal: everyone's qualifying rides on one timeline
export function evaluateTeam(rule, perUser) {
  const all = perUser.flatMap(({ userId, rides, window }) => qualifying(rule, rides, window).map((r) => ({ ...r, userId })))
    .sort((a, b) => a.end - b.end);
  let value = 0, finishedAt = null;
  for (const r of all) {
    value += metricOf(rule.metric, r);
    if (finishedAt == null && rule.target && value >= rule.target) finishedAt = r.end;
  }
  return { value, finishedAt };
}

// periods for leaderboards (Tehran time; the Iranian week starts on Saturday)
export function periodStart(period, now) {
  if (period === 'all') return 0;
  const local = new Date(now + TEHRAN_MS);
  local.setUTCHours(0, 0, 0, 0);
  if (period === 'month') local.setUTCDate(1);
  else local.setUTCDate(local.getUTCDate() - ((local.getUTCDay() + 1) % 7)); // back to Saturday
  return local.getTime() - TEHRAN_MS;
}
