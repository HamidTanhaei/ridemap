// Pure rules for celebrations: Kudos amounts, caps, streaks and the Team Spirit trophies.
export const REACTIONS = ['fire', 'power', 'trophy', 'love', 'party', 'clap', 'rocket'];
export const DAILY_KUDOS_CAP = 100;   // kudos from celebrations, per user per Tehran day
export const MEGAS_PER_DAY = 3;
export const FIRST_WINDOW_MS = 3600_000;

// Iran has no DST since 2022: Tehran = UTC+3:30
export const tehranDay = (t) => new Date(t + 3.5 * 3600_000).toISOString().slice(0, 10);
export const prevDay = (day) => new Date(Date.parse(day + 'T00:00:00Z') - 86400_000).toISOString().slice(0, 10);

export function giveKudos({ mega, first, combo }) {
  return 5 * (mega ? 2 : 1) + (first ? 10 : 0) + (combo >= 2 ? Math.min(combo - 1, 5) * 2 : 0);
}
export const receiveKudos = ({ mega }) => 10 * (mega ? 2 : 1);
export const capKudos = (amount, alreadyToday) => Math.max(0, Math.min(amount, DAILY_KUDOS_CAP - alreadyToday));

export function nextStreak(social, day) {
  if (social.last_cheer_day === day) return { streak: social.cheer_streak, changed: false };
  const streak = social.last_cheer_day === prevDay(day) ? social.cheer_streak + 1 : 1;
  return { streak, changed: true };
}

// Team Spirit trophy family (ids must match js/awards.js in the app)
export const SOCIAL_TROPHIES = [
  { id: 'cheer-10', stat: 'given', min: 10 }, { id: 'cheer-50', stat: 'given', min: 50 },
  { id: 'cheer-200', stat: 'given', min: 200 }, { id: 'cheer-1000', stat: 'given', min: 1000 },
  { id: 'crowd-10', stat: 'received', min: 10 }, { id: 'crowd-50', stat: 'received', min: 50 },
  { id: 'crowd-200', stat: 'received', min: 200 }, { id: 'crowd-1000', stat: 'received', min: 1000 },
  { id: 'lightning-25', stat: 'firsts', min: 25 },
  { id: 'hype-10', stat: 'maxOnOneBadge', min: 10 },
  { id: 'goodfriend-7', stat: 'bestStreak', min: 7 },
  { id: 'rally-5', stat: 'bestCombo', min: 5 },
];
export const socialEarned = (stats) => SOCIAL_TROPHIES.filter((t) => (stats[t.stat] || 0) >= t.min).map((t) => t.id);
export function socialProgress(stats) {
  const out = {};
  for (const t of SOCIAL_TROPHIES) out[t.id] = { value: stats[t.stat] || 0, target: t.min };
  return out;
}
