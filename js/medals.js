// Medal art: one SVG generator used by the trophy case, the celebration and the share card.
import { TROPHY_BY_ID, FAMILIES } from './awards.js';

const METALS = {
  bronze: ['#ffd2a8', '#d68a4c', '#8a4b1f', '#5a2e10'],
  silver: ['#ffffff', '#c9d0d8', '#7d8691', '#4b525b'],
  gold: ['#fff6c2', '#f7c948', '#b7801b', '#6e4a0c'],
  platinum: ['#f2fdff', '#a9e4f5', '#4e93ad', '#22495a'],
  special: ['#ffd1f3', '#c77dff', '#6a2bc2', '#35106e'],
  locked: ['#5c5c61', '#3a3a3e', '#26262a', '#18181b'],
};
export const RIBBONS = {
  distance: ['#fa114f', '#b30a38'], longride: ['#ff9f0a', '#c06f00'], climb: ['#34c759', '#1f8a3a'],
  explore: ['#00e0ff', '#0090b0'], streak: ['#ff6b00', '#c24400'], rings: ['#a6ff00', '#62a300'],
  special: ['#bf5af2', '#7d2fb0'], weather: ['#64d2ff', '#2f8fc2'], team: ['#ff7ab8', '#e0368c'],
};
export const TIER_NAMES = { bronze: 'Bronze', silver: 'Silver', gold: 'Gold', platinum: 'Platinum', special: 'Special' };

// 24×24 emblem paths (stroked white)
const E = {
  road: '<path d="M8 21 10.5 3M16 21 13.5 3"/><path d="M12 5v2.5M12 10.5v3M12 16.5v3"/>',
  flag: '<path d="M6 21V4"/><path d="M6 4.5c3-1.6 5 1.6 8 0s4-.4 4-.4v8.5s-1-1.2-4 .4-5-1.6-8 0"/>',
  mountain: '<path d="M2.5 19.5 9 8l3.5 6 2.5-4 6.5 9.5z"/><path d="M7.4 10.8 9 12.2l1.6-1.4"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="M15.8 8.2 13.4 13.4 8.2 15.8l2.4-5.2z" fill="currentColor"/>',
  flame: '<path d="M12 21c-4 0-6.5-2.6-6.5-6.2 0-3.3 2.3-5 3.3-7.8.4 1.6 1.2 2.6 2.2 3 0-3.4 1.6-5.8 4-7 0 3.6 3.5 5.6 3.5 10.6 0 4.6-2.7 7.4-6.5 7.4z"/><path d="M12 21c-1.6 0-2.7-1.1-2.7-2.7 0-1.8 1.6-2.5 2.2-4 .9 1 3.2 2.1 3.2 4 0 1.6-1.1 2.7-2.7 2.7z"/>',
  rings: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5.8"/><circle cx="12" cy="12" r="2.6"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z"/>',
  cloud: '<path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9a4.5 4.5 0 0 1 0 9z"/>',
  sunrise: '<path d="M4 18h16M7 18a5 5 0 0 1 10 0M12 6V3.5M5.6 9.6 4 8M18.4 9.6 20 8M8 21h8"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/><path d="M17 4l.6 1.4L19 6l-1.4.6L17 8l-.6-1.4L15 6l1.4-.6z" fill="currentColor"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M9 14.5h6" />',
  bolt: '<path d="M13.5 2.5 5 13.5h6l-1 8 8.5-11h-6z"/>',
  rain: '<path d="M7 14.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 5.5a4.5 4.5 0 0 1 0 9z"/><path d="M8.5 17.5l-1 3M12.5 17.5l-1 3M16.5 17.5l-1 3"/>',
  sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>',
  snow: '<path d="M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6"/><path d="M9.5 4 12 6.3 14.5 4M9.5 20 12 17.7 14.5 20"/>',
  leaf: '<path d="M5 19c0-8 5-13.5 15-14 0 9.5-5.5 15-13 14.5"/><path d="M5 19c3-5 6-7.5 9.5-9"/>',
};
const EMBLEM_FOR = {
  'early-bird': 'sunrise', 'night-owl': 'moon', 'friday-4': 'calendar', speedster: 'bolt',
  'rain-rider': 'rain', 'hot-day': 'sun', 'cold-day': 'snow', 'clean-air': 'leaf',
};

let uid = 0;
const fmtNum = (v) => v.toLocaleString('en-US');

// Painted badge images (AI-generated, transparent webp) — one per trophy in badges/<id>.webp.
export const badgeURL = (id, small = false) => `badges/${small ? 'sm/' : ''}${id}.webp`;

// medal(trophyId, {locked, size}): the painted badge (locked = grey + dim via CSS).
// Lists use 256 px thumbnails (4× less to decode than the 512 px art used for the big view/share card).
export function medalSVG(id, { locked = false, size = 96 } = {}) {
  const t = TROPHY_BY_ID[id];
  return `<img class="medal badge${locked ? ' locked' : ''}" src="${badgeURL(id, size <= 110)}" width="${size}" height="${size}" alt="${t.name}" loading="lazy" decoding="async">`;
}

// vector fallback (kept for reference / offline art)
export function medalVector(id, { locked = false, size = 96 } = {}) {
  const t = TROPHY_BY_ID[id];
  const m = METALS[locked ? 'locked' : t.tier];
  const rib = locked ? ['#3a3a3e', '#2a2a2e'] : RIBBONS[t.family];
  const u = `md${++uid}`;
  const emblem = E[EMBLEM_FOR[id] || FAMILIES[t.family].emblem];
  const label = ['distance', 'longride', 'explore', 'climb', 'streak', 'rings'].includes(t.family)
    ? `${fmtNum(t.threshold)}${t.family === 'climb' ? ' M' : t.family === 'streak' || t.family === 'rings' ? (t.threshold === 1 ? ' DAY' : ' DAYS') : ' KM'}` : '';
  const ink = locked ? '#7c7c82' : '#ffffff';
  return `<svg xmlns="http://www.w3.org/2000/svg" class="medal${locked ? ' locked' : ''}" viewBox="0 0 120 132" width="${size}" height="${size * 1.1}" role="img" aria-label="${t.name}">
  <defs>
    <linearGradient id="${u}r" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${m[0]}"/><stop offset=".45" stop-color="${m[1]}"/><stop offset="1" stop-color="${m[3]}"/></linearGradient>
    <linearGradient id="${u}r2" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${m[0]}"/><stop offset=".5" stop-color="${m[2]}"/><stop offset="1" stop-color="${m[1]}"/></linearGradient>
    <radialGradient id="${u}f" cx=".35" cy=".3" r=".85"><stop offset="0" stop-color="${m[1]}"/><stop offset=".6" stop-color="${m[2]}"/><stop offset="1" stop-color="${m[3]}"/></radialGradient>
    <linearGradient id="${u}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <linearGradient id="${u}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${rib[0]}"/><stop offset="1" stop-color="${rib[1]}"/></linearGradient>
  </defs>
  <path d="M38 4h18l10 44H48z" fill="url(#${u}b)"/><path d="M82 4H64L54 48h18z" fill="url(#${u}b)" opacity=".85"/>
  <path d="M38 4h18l2 9H40z" fill="#000" opacity=".18"/>
  <circle cx="60" cy="78" r="50" fill="#000" opacity=".35" transform="translate(0 3)"/>
  <circle cx="60" cy="78" r="50" fill="url(#${u}r)"/>
  <circle cx="60" cy="78" r="44" fill="url(#${u}r2)"/>
  <circle cx="60" cy="78" r="39" fill="url(#${u}f)"/>
  <circle cx="60" cy="78" r="39" fill="none" stroke="${m[0]}" stroke-opacity=".35" stroke-width="1"/>
  <circle cx="60" cy="78" r="33" fill="none" stroke="#000" stroke-opacity=".18" stroke-width="1" stroke-dasharray="2 3"/>
  <g transform="translate(60 ${label ? 71 : 78}) scale(${label ? 1.45 : 1.75}) translate(-12 -12)" fill="none" stroke="${ink}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" color="${ink}" style="filter:drop-shadow(0 1px 1px rgba(0,0,0,.45))">${emblem}</g>
  ${label ? `<text x="60" y="104" text-anchor="middle" font-family="-apple-system, 'SF Pro Rounded', 'Segoe UI', Roboto, sans-serif" font-weight="800" font-size="${label.length > 7 ? 9.5 : 11}" letter-spacing=".6" fill="${ink}" style="filter:drop-shadow(0 1px 1px rgba(0,0,0,.5))">${label}</text>` : ''}
  <ellipse cx="50" cy="52" rx="30" ry="14" fill="url(#${u}g)" transform="rotate(-18 50 52)"/>
</svg>`;
}
