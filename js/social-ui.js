// Friends + celebrations UI: profile setup, my profile (QR / share / lists), friend profiles,
// and the two open-app modals ("friends earned badges → Celebrate", "your friends celebrated you").
import { api, account, signedIn, register, recover, login, handleAvailable, updateLocalProfile, queueRides, queueTrophies, flush, SHARE_BASE, setChallengeHook } from './api.js';
import { TROPHY_BY_ID, TROPHIES } from './awards.js';
import { medalSVG, badgeURL, RIBBONS, TIER_NAMES } from './medals.js';
import { playReaction, rollUp, REACTION_EMOJI } from './fx.js';
import * as groups from './groups-ui.js';
import * as lab from './sensorlab.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ago = (t) => {
  const s = (Date.now() - new Date(t).getTime()) / 1000;
  return s < 90 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
};
const trophyName = (id) => TROPHY_BY_ID[id]?.name || id;
const fmtKm = (km) => (Math.round(km * 10) / 10).toFixed(1);

// ---------- icons (24×24) ----------
const P = {
  fire: 'M12 2c1 3.6 5.5 5.8 5.5 10.6A5.5 5.5 0 0 1 6.5 13c0-2.2 1-3.8 2.2-4.9 0 2.1 1 3.2 2.1 3.2 0-3.2-1-5.6 1.2-9.3z',
  power: 'M13 2 4 14h7l-1 8 9-12h-7l1-8z',
  trophy: 'M7 3h10v6a5 5 0 0 1-10 0V3zM5 5h2v4a3 3 0 0 1-3-3V5h1zM17 5h2v1a3 3 0 0 1-3 3V5h1zM11 14h2v3h3v4H8v-4h3z',
  love: 'M12 21s-8-4.9-8-11.2A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8 2.8C20 16.1 12 21 12 21z',
  sparkle: 'M12 2l2 5.5L19.5 9.5 14 11.5 12 17l-2-5.5L4.5 9.5 10 7.5zM19 14l1 2.6 2.6 1-2.6 1L19 21.2l-1-2.6-2.6-1 2.6-1z',
  popper: 'M3.5 21 8.6 6.8l8.6 8.6L3.5 21zM14 2.5c.8 1.8.4 3.4-1 4.4l-1-1c.8-.6 1-1.4.5-2.6l1.5-.8zM21.5 10c-1.8-.8-3.4-.4-4.4 1l1 1c.6-.8 1.4-1 2.6-.5l.8-1.5zM18 2l1 2.4 2.4 1-2.4 1L18 8.8l-1-2.4-2.4-1 2.4-1z',
  padlock: 'M7 10V7a5 5 0 0 1 10 0v3h1a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h1zm3 0h4V7a2 2 0 0 0-4 0v3zm2 4a1.6 1.6 0 0 0-.8 3V19h1.6v-2a1.6 1.6 0 0 0-.8-3z',
  key: 'M8 3a5 5 0 0 1 4.6 7H22v4h-2v3h-3v-3h-2v3h-3v-3.4A5 5 0 1 1 8 3zm0 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  people: 'M9 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM1.5 21c0-4.2 3.3-6.5 7.5-6.5s7.5 2.3 7.5 6.5zM16 4.2a4 4 0 0 1 0 7.6c3.6.6 6.5 2.9 6.5 9.2h-4.2',
};
const S = {  // stroked
  close: ['M6 6l12 12M18 6 6 18', 2.6], check: ['M5 12.5l4.5 4.5L19 7.5', 3.2], share: ['M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M12 3v13M7 8l5-5 5 5', 2.8],
  follow: ['M9 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM2 21c0-4 3-6 7-6s7 2 7 6M19 8v6M16 11h6', 2.8], copy: ['M11 9h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM5 15V5a2 2 0 0 1 2-2h8', 2.6],
  link: ['M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1', 2.8], search: ['M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM20 20l-3.5-3.5', 2.6],
  bike: ['M6 13.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM18 13.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM6 17l4-8h5l3 8M10 9h-2M15 9l1-3h2', 3],
  bell: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10 21h4', 2.8], lock: ['M7 11h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 11V8a4 4 0 0 1 8 0v3', 2.4],
  eye: ['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6z', 2.4],
  qr: ['M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM15 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM4 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1zM14 14h3v3h-3zM18 18h3v3h-3zM18 14h3M14 18v3', 2.2],
};
const ic = (name, size = 20, extra = '') => P[name]
  ? `<svg class="kd-ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" ${extra} aria-hidden="true"><path d="${P[name]}"/></svg>`
  : `<svg class="kd-ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${S[name][1]}" stroke-linecap="round" stroke-linejoin="round" ${extra} aria-hidden="true"><path d="${S[name][0]}"/></svg>`;

// the four reactions in the picker (server also accepts the older party/clap/rocket)
const REACTS = ['fire', 'power', 'trophy', 'love'];
const REACT_LABEL = { fire: 'Fire', power: 'Power', trophy: 'Trophy', love: 'Love', party: 'Party', clap: 'Clap', rocket: 'Rocket' };
const reactIcon = (r, size) => ic(REACTS.includes(r) ? r : r === 'rocket' ? 'power' : r === 'clap' ? 'love' : 'trophy', size, r === 'power' ? 'stroke="#B98400" stroke-width="1" stroke-linejoin="round"' : '');
const reactCoin = (r) => ({ fire: 'fire', power: 'gold', trophy: 'cyan', love: 'love', rocket: 'gold', clap: 'love', party: 'cyan' })[r] || 'fire';

// ---------- avatars: initial on a candy gradient. avatar = "c<N>" picks a colour; old emoji avatars fall back to a hashed colour ----------
const AV_COLORS = [
  ['#FFD27A', '#F2A93B'], ['#FFA25C', '#F0641E'], ['#7DB6FF', '#2F6BFF'], ['#E4FF7A', '#9ED100', '#3B5C00'], ['#E37BFF', '#B23DE0'],
  ['#FFB3CB', '#F0588A'], ['#7FE8FF', '#22B5E8', '#06324A'], ['#F0C36A', '#B8862A'], ['#FFFFFF', '#C9CED8', '#2A2E38'], ['#B4C0D2', '#6E7D94'],
];
const hash = (s) => [...String(s || '')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const avColor = (u) => { const m = /^c(\d)$/.exec(u?.avatar || ''); return AV_COLORS[m ? +m[1] : hash(u?.handle || u?.displayName) % AV_COLORS.length]; };
const initial = (u) => esc([...(u?.displayName || u?.handle || '?').trim()][0]?.toUpperCase() || '?');
function av(u, size = 44, { online = false } = {}) {
  const [a1, a2, at] = avColor(u);
  return `<span class="av${at ? ' dark' : ''}" style="--s:${size}px;--a1:${a1};--a2:${a2};--at:${at || '#fff'}">${initial(u)}${online ? '<i class="online" aria-label="Riding now"></i>' : ''}</span>`;
}
const ringAv = (u, size) => `<span class="av-ring" style="width:${size}px;height:${size}px">${av(u, size - 8)}</span>`;
const pillAv = (u) => { const [a1, a2] = avColor(u); return `<span class="av dark" style="--s:32px;--a1:${a1};--a2:${a2};--at:rgba(0,0,0,.6);box-shadow:inset 0 1px 0 rgba(255,255,255,.6);font-family:var(--kd-body);font-weight:900;font-size:15px">${initial(u)}</span>`; };
const tierOf = (id) => TROPHY_BY_ID[id]?.tier || 'gold';
const RAYS = { gold: ['rgba(255,214,102,.28)', 'rgba(255,190,70,.55)'], silver: ['rgba(220,230,245,.25)', 'rgba(200,215,235,.45)'], bronze: ['rgba(255,170,110,.26)', 'rgba(230,130,60,.5)'],
  platinum: ['rgba(140,230,255,.26)', 'rgba(91,211,240,.5)'], special: ['rgba(232,80,220,.3)', 'rgba(227,123,255,.5)'] };

let host = null;            // callbacks from app.js
let me = null;              // last /v1/me
let modalOpen = false;
let lastPendingCheck = 0;

export function initSocial(h) {
  host = h;
  document.getElementById('btn-sheet-extra')?.addEventListener('click', (e) => { if (extraAct) onSocialClick(e.currentTarget); });
  if (signedIn()) refreshMe();
  lab.initSensorLab(h);
  groups.initGroups({ ...h, shareBase: SHARE_BASE, celebrate: () => playReaction('party', document.getElementById('toast')) });
  setChallengeHook((list) => groups.onChallengeProgress(list));
  addEventListener('online', () => flush());
  setInterval(() => { if (document.visibilityState === 'visible') pollInbox(); }, 60_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { flush(); pollInbox(); if (Date.now() - lastPendingCheck > 60_000) checkPending(); }
  });
}

async function refreshMe() {
  try {
    me = await api('GET', '/v1/me');
    updateLocalProfile(me.user);
    const s = await api('GET', '/v1/me/social');
    host.onSocial({ trophies: s.trophies, progress: s.progress });
  } catch (e) { console.warn('me', e.message); }
  return me;
}

// ---------- sync hooks from app.js ----------
export function onRideSaved(ride, awards) {
  if (!signedIn()) return;
  queueRides([ride]); queueTrophies(awards.earned); flush();
}
export function onAwardsChanged(awards) { if (signedIn()) { queueTrophies(awards.earned); flush(); } }

// ---------- Activity home card ----------
export function socialHomeHTML() {
  if (!signedIn()) {
    const demo = [{ displayName: 'S', avatar: 'c0' }, { displayName: 'A', avatar: 'c2' }, { displayName: 'M', avatar: 'c4' }, { displayName: 'R', avatar: 'c1' }];
    return `<h3 class="act-h">Friends</h3><div class="kd-home cta">
      <div class="kd-home-stack">${demo.map((u) => av(u, 44)).join('')}</div>
      <b class="kd-h2">Ride with friends</b><p>Follow friends, celebrate their badges, earn Kudos and compete.</p>
      <button class="kd-btn lime md" data-act="soc-setup" style="width:100%">CREATE YOUR PROFILE</button>
      <button class="kd-link" data-act="soc-recover">I already have a profile · Sign in</button></div>`;
  }
  const a = account(), s = me?.social;
  return `<h3 class="act-h">Friends</h3><button class="kd-home" data-act="soc-me">
    <div class="kd-prof">${ringAv(a, 58)}<div class="kd-prof-name"><b>${esc(a.displayName)}</b><span>@${esc(a.handle)}</span></div></div>
    ${tilesHTML([['k', 'K', s ? s.kudos.toLocaleString('en-US') : '–', 'Kudos'], ['fire', ic('fire', 15), s ? s.cheerStreak : '–', 'Cheer streak'],
      ['cyan', ic('people', 15), me ? me.followers : '–', 'Followers'], ['purple', ic('bike', 15), me ? me.following : '–', 'Following']])}</button>${groups.groupsHomeHTML()}`;
}
const tilesHTML = (tiles) => `<div class="kd-tiles">${tiles.map(([c, i, v, l]) => `<div class="kd-tile"><span class="kd-coin ${c}">${i}</span><b>${v}</b><span>${l}</span></div>`).join('')}</div>`;

// ---------- views inside the Activity sheet ----------
export const isSocialView = (v) => v.startsWith('social:');
let tab = 'friends';           // friends list segment
let extraAct = null;           // header button action

function setExtra(icon, act) {
  const b = document.getElementById('btn-sheet-extra');
  if (!b) return;
  extraAct = act;
  if (act) b.dataset.act = act; else delete b.dataset.act;
  b.classList.toggle('on', !!act);
  b.innerHTML = act ? ic(icon, 20) : '';
}
export function leaveSocial() { setExtra(null, null); }

export async function renderSocialView(el, v, setTitle) {
  const [, kind, arg] = v.match(/^social:([a-z]+):?(.*)$/) || [];
  setExtra(null, null);
  if (groups.handles(kind)) return groups.renderView(el, kind, arg, setTitle, setExtra);
  if (lab.handles(kind)) return lab.renderView(el, kind, arg, setTitle);
  if (kind === 'setup') { setTitle('Your profile'); el.innerHTML = setupHTML(); return wireSetup(el); }
  if (kind === 'recover') { setTitle('Sign in'); el.innerHTML = recoverHTML(); return; }
  if (kind === 'password') { setTitle('Password'); el.innerHTML = '<div class="soc-loading"><i></i></div>'; await refreshMe(); el.innerHTML = passwordHTML(); return; }
  if (kind === 'code') { setTitle('Save your code'); el.innerHTML = codeHTML(arg); return; }
  el.innerHTML = '<div class="soc-loading"><i></i></div>';
  try {
    if (kind === 'me') { setTitle('Friends'); el.innerHTML = await friendsHTML(); drawQR(el); }
    else if (kind === 'qr') { setTitle('My profile'); await refreshMe(); el.innerHTML = myProfileHTML(); drawQR(el); }
    else if (kind === 'user') { const p = await api('GET', `/v1/users/${encodeURIComponent(arg)}`); setTitle(''); el.innerHTML = userHTML(p); }
  } catch (e) {
    el.innerHTML = `<div class="kd-err">${e.status === 404 ? 'User not found.' : `Couldn’t reach RideMap online.<br><small>${esc(e.message)}</small>`}</div>`;
  }
}

function avPicker(sel, name) {
  return AV_COLORS.map((_, i) => `<button class="${i === sel ? 'on' : ''}" data-av="c${i}" aria-label="Colour ${i + 1}">${av({ displayName: name || '?', avatar: `c${i}` }, 46)}</button>`).join('');
}
function setupHTML() {
  return `<div class="kd-page soc-form">
    <div class="kd-card kd-glass">
      <div class="kd-setup-av" id="soc-av-preview">${ringAv({ displayName: '?', avatar: 'c0' }, 88)}</div>
      <div class="kd-colors">${avPicker(0, '?')}</div>
    </div>
    <label class="kd-form-lbl">Name<span class="kd-field"><input id="soc-name" maxlength="40" placeholder="Your name" autocomplete="name"></span></label>
    <label class="kd-form-lbl">Username<span class="kd-field"><span class="pre">@</span><input id="soc-handle" maxlength="20" placeholder="username" autocapitalize="none" autocomplete="off" spellcheck="false"></span>
      <small id="soc-handle-msg" class="kd-hint">Letters, numbers, _ and . (3–20)</small></label>
    <label class="kd-form-lbl">Password<span class="kd-field"><input id="soc-pw" type="password" maxlength="128" placeholder="At least 6 characters" autocomplete="new-password"><button type="button" class="kd-eye" data-act="soc-eye" aria-label="Show password">${ic('eye', 20)}</button></span>
      <small class="kd-hint">You’ll use your username + password to sign in on a new phone.</small></label>
    <p class="kd-hint" style="margin:0 4px">Friends only see ride totals (distance, time, climb) and your badges — never your GPS route. Next, you can choose to back your rides up privately.</p>
    <div class="kd-spacer"></div>
    <button class="kd-btn lime" data-act="soc-create">CREATE PROFILE</button></div>`;
}
function wireSetup(el) {
  const inp = el.querySelector('#soc-handle'), msg = el.querySelector('#soc-handle-msg');
  let t = null;
  inp.addEventListener('input', () => {
    inp.value = inp.value.toLowerCase().replace(/[^a-z0-9_.]/g, '');
    clearTimeout(t);
    if (inp.value.length < 3) { msg.textContent = 'Letters, numbers, _ and . (3–20)'; msg.className = 'kd-hint'; return; }
    t = setTimeout(async () => {
      try { const r = await handleAvailable(inp.value); msg.textContent = r.available ? `@${inp.value} is available ✓` : 'Taken — try another'; msg.className = `kd-hint ${r.available ? 'ok' : 'bad'}`; } catch { /* offline */ }
    }, 350);
  });
  el.querySelector('#soc-name').addEventListener('input', (e) => {
    if (!inp.dataset.touched && !inp.value) inp.placeholder = e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, '').slice(0, 20) || 'username';
    repaintAvatars(el);
  });
  inp.addEventListener('keydown', () => { inp.dataset.touched = 1; });
}
function repaintAvatars(el) {
  const name = el.querySelector('#soc-name')?.value || '?';
  const sel = Number((el.querySelector('.kd-colors .on')?.dataset.av || 'c0').slice(1));
  el.querySelector('.kd-colors').innerHTML = avPicker(sel, name);
  el.querySelector('#soc-av-preview').innerHTML = ringAv({ displayName: name, avatar: `c${sel}` }, 88);
}
function recoverHTML() {
  return `<div class="kd-page soc-form">
    <p class="kd-p" style="margin:0 4px">New phone? Sign in with your username and password — your Kudos, friends and badges come with you.</p>
    <label class="kd-form-lbl">Username<span class="kd-field"><span class="pre">@</span><input id="rec-handle" autocapitalize="none" autocomplete="username"></span></label>
    <label class="kd-form-lbl" id="rec-pw-row">Password<span class="kd-field"><input id="rec-pw" type="password" maxlength="128" placeholder="Your password" autocomplete="current-password"><button type="button" class="kd-eye" data-act="soc-eye" aria-label="Show password">${ic('eye', 20)}</button></span></label>
    <label class="kd-form-lbl hidden" id="rec-code-row">Secret key<span class="kd-field"><input id="rec-code" placeholder="XXXX-XXXX-XXXX" autocapitalize="characters" autocomplete="off"></span>
      <small class="kd-hint">The code shown when you created your profile (before passwords existed).</small></label>
    <button class="kd-link" style="align-self:flex-start;padding:0 4px" data-act="soc-use-code">Made your profile before passwords? Use your secret key</button>
    <div class="kd-spacer"></div>
    <button class="kd-btn lime" data-act="soc-do-recover">SIGN IN</button></div>`;
}
function passwordHTML() {
  const has = !!me?.user?.hasPassword;
  return `<div class="kd-page soc-form">
    <div class="kd-spacer"></div>
    <section class="kd-hero-card kd-glass">
      <div class="kd-hero-ico"><i class="kd-rays" style="--r:200px"></i><div class="kd-tile-ico">${ic('padlock', 50, 'stroke="#9A5314" stroke-width="0.8" stroke-linejoin="round"')}</div></div>
      <h2 class="kd-h2">${has ? 'Change password' : 'Set a password'}</h2>
      <p class="kd-p">${has ? 'Enter your current password, then the new one.' : 'Sign in on a new phone with <b>@' + esc(account().handle) + '</b> and this password — no codes to keep.'}</p>
      <div style="display:flex;flex-direction:column;gap:10px;width:100%;margin-top:18px">
        ${has ? `<span class="kd-field"><input id="pw-current" type="password" maxlength="128" placeholder="Current password" autocomplete="current-password"><button type="button" class="kd-eye" data-act="soc-eye" aria-label="Show password">${ic('eye', 20)}</button></span>` : ''}
        <span class="kd-field"><input id="pw-new" type="password" maxlength="128" placeholder="New password (6+ characters)" autocomplete="new-password"><button type="button" class="kd-eye" data-act="soc-eye" aria-label="Show password">${ic('eye', 20)}</button></span>
        <span class="kd-field"><input id="pw-again" type="password" maxlength="128" placeholder="Type it again" autocomplete="new-password"><button type="button" class="kd-eye" data-act="soc-eye" aria-label="Show password">${ic('eye', 20)}</button></span>
      </div>
    </section>
    <div class="kd-spacer"></div>
    <button class="kd-btn lime" data-act="soc-save-pw">SAVE PASSWORD</button></div>`;
}
function codeHTML(code) {
  const parts = String(code).split('-');
  return `<div class="kd-page">
    <div class="kd-spacer"></div>
    <section class="kd-hero-card kd-glass">
      <div class="kd-hero-ico"><i class="kd-rays" style="--r:200px"></i><div class="kd-tile-ico">${ic('key', 54, 'stroke="#9A5314" stroke-width="0.8" stroke-linejoin="round"')}</div></div>
      <h2 class="kd-h2">Your secret key</h2>
      <p class="kd-p">It’s the only way to move your rides, badges and Kudos to a new phone. We show it once.</p>
      <div class="kd-code" style="grid-template-columns:repeat(${parts.length},minmax(0,1fr))">${parts.map((p) => `<div>${esc(p)}</div>`).join('')}</div>
      <button class="kd-btn ghost md" style="margin-top:18px" data-act="soc-copy" data-text="${esc(code)}">${ic('copy', 18)}COPY CODE</button>
    </section>
    <div class="kd-spacer"></div>
    <button class="kd-btn lime" data-act="soc-me">I SAVED IT</button></div>`;
}

// my profile card + QR card (shared by the empty Friends page and the QR view)
function profileCardHTML() {
  const a = account(), s = me?.social;
  const streak = host.awards()?.streak?.current || 0;
  return `<section class="kd-card kd-glass">
    <div class="kd-prof">${ringAv(a, 66)}<div class="kd-prof-name"><b>${esc(a.displayName)}</b><span>@${esc(a.handle)}</span></div></div>
    ${tilesHTML([['k', 'K', s ? s.kudos.toLocaleString('en-US') : 0, 'Kudos'], ['fire', ic('fire', 15), streak, 'Streak'],
      ['cyan', ic('people', 15), me?.followers ?? 0, 'Followers'], ['purple', ic('bike', 15), me?.following ?? 0, 'Following']])}</section>`;
}
function qrCardHTML() {
  const link = `${SHARE_BASE}/u/${account().handle}`;
  return `<section class="kd-card kd-share kd-glass"><div class="kd-qr" data-link="${esc(link)}"></div>
    <div class="kd-share-txt"><b>Add riding buddies</b><span>Friends scan this or open your link to follow you.</span>
      <button class="kd-btn cyan sm" data-act="soc-share-link" data-link="${esc(link)}">${ic('link', 16)}SHARE MY LINK</button></div></section>`;
}
const searchHTML = () => `<label class="kd-field">${ic('search', 20, 'style="color:#C3C7D0"')}<input id="soc-q" type="search" placeholder="Find riders by @username or name" autocapitalize="none" autocomplete="off"></label>
  <div id="soc-results"></div>`;
const pauseHTML = () => `<label class="kd-switch kd-glass"><span><b>Pause celebration pop-ups</b><small>You’ll still get Kudos</small></span>
  <input type="checkbox" role="switch" id="soc-pause" ${me?.user?.celebrationsPaused ? 'checked' : ''}><span class="tg"></span></label>`;
const passwordRowHTML = () => me?.user?.hasPassword
  ? `<button class="kd-row kd-glass" data-act="soc-password"><span class="kd-coin gold" style="--c:42px">${ic('padlock', 22)}</span>
      <div class="kd-who"><span class="name">Password</span><span class="sub">Change the password you sign in with</span></div></button>`
  : `<button class="kd-row hot" data-act="soc-password"><span class="kd-coin gold" style="--c:42px">${ic('padlock', 22)}</span>
      <div class="kd-who"><span class="name">Set a password</span><span class="sub" style="white-space:normal">So you can sign in on a new phone</span></div></button>`;
function myProfileHTML() {
  return `<div class="kd-page">${profileCardHTML()}${qrCardHTML()}${passwordRowHTML()}${pauseHTML()}</div>`;
}

// what a friend's row says under their name
function activityLine(u) {
  const days = u.lastRideAt ? Math.floor((Date.now() - new Date(u.lastRideAt).getTime()) / 86400_000) : null;
  const wk = u.kmWeek ? ` · ${fmtKm(u.kmWeek)} km this week` : '';
  if (u.streak >= 2) return `${ic('fire', 14, 'style="color:#FF8A3D"')}<b>${u.streak}-day streak</b>${wk}`;
  if (days === null) return 'No rides yet';
  if (days === 0) return `Rode today${wk}`;
  if (days === 1) return `Rode yesterday${wk}`;
  return `Last ride ${days} days ago`;
}
const ridingNow = (u) => u.lastRideAt && Date.now() - new Date(u.lastRideAt).getTime() < 30 * 60_000;
const idle = (u) => !u.lastRideAt || Date.now() - new Date(u.lastRideAt).getTime() > 3 * 86400_000;
function personRow(u, mode) {
  let right = '';
  if (mode === 'followers' && !u.isFollowing) right = `<button class="kd-btn lime sm" data-act="soc-follow" data-id="${u.id}">FOLLOW BACK</button>`;
  else if (u.isFollowing && idle(u)) right = `<button class="kd-btn cyan sm" data-act="soc-nudge" data-id="${u.id}" data-name="${esc(u.displayName)}">${ic('bell', 16)}NUDGE</button>`;
  else if (u.lastTrophy) right = `<span class="kd-badge" title="${esc(trophyName(u.lastTrophy.id))}"><img src="${badgeURL(u.lastTrophy.id, true)}" alt="${esc(trophyName(u.lastTrophy.id))}"></span>`;
  return `<div class="kd-row kd-glass" data-user="${esc(u.handle)}">${av(u, 46, { online: ridingNow(u) })}
    <div class="kd-who"><span class="name">${esc(u.displayName)}</span><span class="sub">${activityLine(u)}</span></div>${right}</div>`;
}

let friendData = null;
async function friendsHTML() {
  const [, following, followers, pending] = await Promise.all([refreshMe(), api('GET', '/v1/me/following'), api('GET', '/v1/me/followers'), api('GET', '/v1/me/pending').catch(() => null)]);
  friendData = { following: following.users, followers: followers.users, pending };
  if (!following.users.length && !followers.users.length) {
    return `<div class="kd-page">${profileCardHTML()}${me?.user?.hasPassword ? '' : passwordRowHTML()}${qrCardHTML()}${searchHTML()}
      <div class="kd-empty"><div><h3>Following · 0</h3><p>Follow riders to see their badges and celebrate them.</p></div>
        <div><h3>Followers · 0</h3><p>Share your link so friends can follow you.</p></div></div>${me?.user?.hasPassword ? passwordRowHTML() : ''}${pauseHTML()}</div>`;
  }
  setExtra('qr', 'soc-qr');
  return `<div class="kd-page" id="kd-friends">${friendsBody()}</div>`;
}
function friendsBody() {
  const { following, followers, pending } = friendData;
  const friends = following.filter((u) => u.followsMe);
  const recent = (u) => (u.lastRideAt ? new Date(u.lastRideAt).getTime() : 0) + (u.streak || 0) * 86400_000;
  const list = [...(tab === 'friends' ? friends : tab === 'following' ? following : followers)].sort((a, b) => recent(b) - recent(a));
  const fresh = (pending?.friendBadges || []).filter((b, i, all) => all.findIndex((x) => x.user.id === b.user.id) === i).slice(0, 4);
  const empty = { friends: 'Friends are people you follow who follow you back.', following: 'Follow riders to see their badges and celebrate them.', followers: 'Share your link so friends can follow you.' }[tab];
  return `${me?.user?.hasPassword ? '' : passwordRowHTML()}<div class="kd-seg">${[['friends', `Friends · ${friends.length}`], ['following', 'Following'], ['followers', 'Followers']]
      .map(([k, l]) => `<button class="${k === tab ? 'on' : ''}" data-act="soc-tab" data-tab="${k}">${l}</button>`).join('')}</div>
    ${searchHTML()}
    ${friends.length ? `<button class="kd-row kd-glass" data-act="gr-cnew" data-gid="friends"><span class="kd-coin fire" style="--c:42px">${ic('fire', 20)}</span>
      <div class="kd-who"><span class="name">Challenge friends</span><span class="sub">A quick race — first to 20 km, most km this week…</span></div></button>` : ''}
    ${fresh.length ? `<h2 class="kd-label">New badges to celebrate <span class="n">${fresh.length}</span></h2>
      <div class="kd-list">${fresh.map((b) => `<div class="kd-row hot" data-user="${esc(b.user.handle)}">${av(b.user, 46)}
        <div class="kd-who"><span class="name">${esc(b.user.displayName)}</span><span class="sub">earned <b class="gold">${esc(trophyName(b.trophyId))}</b> · ${ago(b.earnedAt)}</span></div>
        <span class="kd-badge"><img src="${badgeURL(b.trophyId, true)}" alt=""></span>
        <button class="kd-cheer" data-act="soc-celebrate-row" data-owner="${b.user.id}" data-trophy-id="${b.trophyId}" aria-label="Celebrate ${esc(b.user.displayName)}">${ic('sparkle', 22)}</button></div>`).join('')}</div>` : ''}
    <h2 class="kd-label">${tab === 'friends' ? 'All friends' : tab === 'following' ? `Following · ${following.length}` : `Followers · ${followers.length}`}</h2>
    <div class="kd-list">${list.map((u) => personRow(u, tab)).join('') || `<div class="kd-empty"><p>${empty}</p></div>`}</div>
    ${pauseHTML()}`;
}
function drawQR(el) {
  const box = el.querySelector('.kd-qr');
  if (!box || !window.qrcode) return;
  const qr = window.qrcode(0, 'M'); qr.addData(box.dataset.link); qr.make();
  box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

function userHTML(p) {
  const u = p.user, mine = u.id === account()?.userId;
  const earned = p.trophies.filter((t) => TROPHY_BY_ID[t.id]);
  return `<div class="kd-page">
    <section class="kd-card kd-glass">
      <div class="kd-prof">${ringAv(u, 66)}<div class="kd-prof-name"><b>${esc(u.displayName)}</b><span>@${esc(u.handle)}${p.followsMe ? ' · Follows you' : ''}</span></div></div>
      ${tilesHTML([['k', 'K', p.kudos.toLocaleString('en-US'), 'Kudos'], ['gold', ic('trophy', 15), earned.length, 'Badges'],
        ['cyan', ic('people', 15), p.followers, 'Followers'], ['purple', ic('bike', 15), p.following, 'Following']])}
      ${mine ? '' : p.isFollowing
        ? `<button class="kd-btn ghost md" style="width:100%" data-act="soc-unfollow" data-id="${u.id}">${ic('check', 18)}FOLLOWING</button>`
        : `<button class="kd-btn lime md" style="width:100%" data-act="soc-follow" data-id="${u.id}">${ic('follow', 20)}${p.followsMe ? 'FOLLOW BACK' : 'FOLLOW'}</button>`}
    </section>
    <h2 class="kd-label">Badges · ${earned.length}</h2>
    <div class="kd-badges">${earned.map((t) => `<button class="kd-glass" data-act="soc-cheer-quick" data-owner="${u.id}" data-trophy-id="${t.id}" data-done="${t.cheeredByMe ? 1 : 0}">
      ${medalSVG(t.id, { size: 76 })}<b>${esc(trophyName(t.id))}</b><span class="${t.cheeredByMe ? 'done' : ''}">${t.cheeredByMe ? 'Celebrated ✓' : t.cheers ? `${t.cheers} cheers · tap` : 'Tap to celebrate'}</span></button>`).join('')
      || '<div class="kd-empty"><p>No badges yet.</p></div>'}</div>
    ${mine ? '' : `<button class="kd-link danger" data-act="soc-block" data-id="${u.id}">Block @${esc(u.handle)}</button>`}</div>`;
}

// ---------- clicks inside the sheet ----------
export async function onSocialClick(t) {
  const act = t.dataset.act;
  if (t.dataset.user && !act) { host.openView(`social:user:${t.dataset.user}`); return true; }
  if (act?.startsWith('gr-')) return groups.onClick(t);
  if (act?.startsWith('lab-')) return lab.onClick(t);
  if (!act?.startsWith('soc-')) return false;
  const run = async (fn) => { t.classList.add('busy'); try { await fn(); } catch (e) { host.toast(e.code === 'handle_taken' ? 'That username is taken.' : `Couldn’t do that — ${e.message}`); } finally { t.classList.remove('busy'); } };
  switch (act) {
    case 'soc-setup': host.openView('social:setup'); break;
    case 'soc-recover': host.openView('social:recover'); break;
    case 'soc-me': host.openView('social:me', { replace: true }); break;
    case 'soc-qr': host.openView('social:qr'); break;
    case 'soc-tab': {
      tab = t.dataset.tab;
      const box = document.getElementById('kd-friends');
      if (box && friendData) box.innerHTML = friendsBody();
      break;
    }
    case 'soc-create': await run(async () => {
      const root = t.closest('.soc-form');
      const displayName = root.querySelector('#soc-name').value.trim();
      const hIn = root.querySelector('#soc-handle');
      const handle = hIn.value || hIn.placeholder;
      if (!displayName) return host.toast('Add your name.');
      if (!/^[a-z0-9_.]{3,20}$/.test(handle)) return host.toast('Username: 3–20 letters, numbers, _ or .');
      const password = root.querySelector('#soc-pw').value;
      if (password.length < 6) return host.toast('Password: at least 6 characters.');
      const avatar = root.querySelector('.kd-colors .on')?.dataset.av || 'c0';
      await register({ displayName, handle, avatar, password });
      queueRides(host.rides()); queueTrophies(host.awards().earned); flush();
      host.openView('social:me', { replace: true });
      host.toast(`Welcome, ${displayName}! 🎉`);
      setTimeout(() => host.onSignedIn?.(), 1500);
    }); break;
    case 'soc-do-recover': await run(async () => {
      const root = t.closest('.soc-form');
      const handle = root.querySelector('#rec-handle').value.trim().replace(/^@/, '').toLowerCase();
      if (!handle) return host.toast('Enter your username.');
      const useCode = !root.querySelector('#rec-code-row').classList.contains('hidden');
      try {
        if (useCode) await recover({ handle, recoveryCode: root.querySelector('#rec-code').value });
        else await login({ handle, password: root.querySelector('#rec-pw').value });
      } catch (e) {
        if (e.code === 'bad_login' || e.code === 'bad_recovery') return host.toast(useCode ? 'Wrong username or secret key.' : 'Wrong username or password.');
        if (e.code === 'no_password') { root.querySelector('[data-act="soc-use-code"]').click(); return host.toast('This profile has no password yet — use your secret key once, then set a password.'); }
        if (e.code === 'locked') return host.toast('Too many tries. Wait 15 minutes and try again.');
        throw e;
      }
      queueRides(host.rides()); queueTrophies(host.awards().earned); flush();
      host.onSignedIn?.(); // brings this rider's backed-up rides to this phone
      if (useCode) { host.openView('social:password', { replace: true }); host.toast('Welcome back! Now set a password.'); }
      else { host.openView('social:me', { replace: true }); host.toast('Welcome back! 🎉'); }
    }); break;
    case 'soc-use-code': {
      const root = t.closest('.soc-form');
      const code = root.querySelector('#rec-code-row').classList.toggle('hidden') === false;
      root.querySelector('#rec-pw-row').classList.toggle('hidden', code);
      t.textContent = code ? 'Use your password instead' : 'Made your profile before passwords? Use your secret key';
      break;
    }
    case 'soc-password': host.openView('social:password'); break;
    case 'soc-eye': {
      const inp = t.parentElement.querySelector('input');
      inp.type = inp.type === 'password' ? 'text' : 'password';
      t.classList.toggle('on', inp.type === 'text');
      break;
    }
    case 'soc-save-pw': await run(async () => {
      const root = t.closest('.soc-form');
      const pw = root.querySelector('#pw-new').value, again = root.querySelector('#pw-again').value;
      if (pw.length < 6) return host.toast('Password: at least 6 characters.');
      if (pw !== again) return host.toast('The two passwords don’t match.');
      try { await api('POST', '/v1/me/password', { password: pw, current: root.querySelector('#pw-current')?.value }); }
      catch (e) { if (e.code === 'bad_current') return host.toast('Current password is wrong.'); throw e; }
      await refreshMe();
      host.toast('Password saved ✓');
      host.back();
    }); break;
    case 'soc-copy': await navigator.clipboard?.writeText(t.dataset.text).catch(() => {}); host.toast('Copied.'); break;
    case 'soc-share-link': await run(async () => {
      const text = `Follow me on RideMap ${t.dataset.link}`;
      if (host.native) await host.native.share.share({ title: 'RideMap', text, url: t.dataset.link });
      else if (navigator.share) await navigator.share({ title: 'RideMap', text, url: t.dataset.link }).catch(() => {});
      else { await navigator.clipboard?.writeText(t.dataset.link); host.toast('Link copied.'); }
    }); break;
    case 'soc-follow': await run(async () => { await api('POST', `/v1/follows/${t.dataset.id}`); host.toast('Following ✓'); host.rerender(); }); break;
    case 'soc-unfollow': await run(async () => { if (!confirm('Unfollow?')) return; await api('DELETE', `/v1/follows/${t.dataset.id}`); host.rerender(); }); break;
    case 'soc-nudge': await run(async () => {
      const r = await api('POST', `/v1/nudges/${t.dataset.id}`);
      host.toast(r.already ? `You already nudged ${t.dataset.name} today.` : `Nudge sent to ${t.dataset.name} 👋`);
      t.innerHTML = `${ic('check', 16)}SENT`; t.disabled = true; navigator.vibrate?.(15);
    }); break;
    case 'soc-block': await run(async () => { if (!confirm('Block this user? They won’t see you and you won’t see them.')) return; await api('POST', `/v1/blocks/${t.dataset.id}`); host.back(); }); break;
    case 'soc-celebrate-row': {
      const b = friendData?.pending?.friendBadges.find((x) => x.user.id === t.dataset.owner && x.trophyId === t.dataset.trophyId);
      if (b && !modalOpen) showFriendBadges([b], friendData.pending.social, () => host.rerender());
      break;
    }
    case 'soc-cheer-quick': {
      if (t.dataset.done === '1') { host.toast('You already celebrated this one 🎉'); break; }
      await run(async () => {
        const reaction = localStorage.getItem('ridemap-reaction') || 'fire';
        const r = await api('POST', '/v1/cheers', { ownerId: t.dataset.owner, trophyId: t.dataset.trophyId, reaction: REACTS.includes(reaction) ? reaction : 'fire' });
        playReaction(reaction, t.querySelector('.medal'));
        t.dataset.done = '1'; const sp = t.querySelector('span:last-child'); sp.textContent = 'Celebrated ✓'; sp.className = 'done';
        if (r.kudosGained) host.toast(`+${r.kudosGained} Kudos${r.first ? ' · First!' : ''}`);
        afterCheer(r);
      });
      break;
    }
    default: return false;
  }
  return true;
}

export function onSocialInput(e) {
  groups.onInput(e);
  if (e.target.id === 'soc-q') {
    clearTimeout(onSocialInput._t);
    const q = e.target.value.trim();
    onSocialInput._t = setTimeout(async () => {
      const box = document.getElementById('soc-results');
      if (!box) return;
      if (q.length < 2) { box.innerHTML = ''; return; }
      try {
        const r = await api('GET', `/v1/users?q=${encodeURIComponent(q)}`);
        box.innerHTML = r.users.map((u) => `<div class="kd-row" data-user="${esc(u.handle)}">${av(u, 42)}
          <div class="kd-who"><span class="name">${esc(u.displayName)}</span><span class="sub">@${esc(u.handle)}</span></div>
          ${u.isFollowing ? '<span class="kd-muted">FOLLOWING</span>' : `<button class="kd-btn lime sm" data-act="soc-follow" data-id="${u.id}">FOLLOW</button>`}</div>`).join('')
          || '<div class="kd-empty"><p>No one found.</p></div>';
      } catch { /* offline */ }
    }, 300);
  }
  if (e.target.id === 'soc-pause' && e.type === 'change') api('PATCH', '/v1/me', { celebrationsPaused: e.target.checked }).catch(() => {});
  const avBtn = e.target.closest?.('[data-av]');
  if (avBtn) {
    avBtn.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === avBtn));
    const root = avBtn.closest('.soc-form'); if (root) repaintAvatars(root);
  }
}

function afterCheer(r) {
  if (r.newTrophies?.length) {
    refreshMe();
    host.toast(`New award: ${r.newTrophies.map(trophyName).join(', ')} 🏅`);
  }
}

// ---------- inbox → notifications ----------
async function pollInbox() {
  if (!signedIn()) return;
  try {
    const after = Number(localStorage.getItem('ridemap-inbox-last') || 0);
    const { items } = await api('GET', `/v1/inbox?after=${after}`);
    if (!items.length) return;
    localStorage.setItem('ridemap-inbox-last', String(items[items.length - 1].id));
    if (!after) return; // first poll after sign-up: don't replay history
    const lines = items.map((i) =>
      i.kind === 'badge' ? [`${i.from.displayName} earned ${i.trophyIds.length > 1 ? `${i.trophyIds.length} awards` : trophyName(i.trophyIds[0])} 🏅`, 'Open RideMap to celebrate'] :
      i.kind === 'cheer' ? [`${REACTION_EMOJI[i.reaction] || '🎉'} ${i.from.displayName} celebrated your ${trophyName(i.trophyId)}${i.mega ? ' — MEGA!' : ''}`, 'Tap to see who cheered'] :
      i.kind === 'follow' ? [`${i.from.displayName} started following you`, i.followBack ? 'Follow back to celebrate each other' : ''] :
      i.kind === 'nudge' ? [`👋 ${i.from.displayName} nudged you`, 'Time for a ride? 🚴'] :
      i.kind === 'trophy' ? [`New award: ${i.trophyIds.map(trophyName).join(', ')} 🏅`, 'Team Spirit'] : groups.inboxLine(i)).filter(Boolean);
    if (items.some((i) => groups.isGroupKind(i.kind))) groups.refresh();
    if (document.visibilityState === 'hidden' && host.notify) host.notify(lines);
    else if (lines.length) {
      host.toast(lines[lines.length - 1][0]);
      if (items.some((i) => i.kind === 'badge' || i.kind === 'cheer')) setTimeout(checkPending, 1500);
    }
  } catch (e) { console.warn('inbox', e.message); }
}

// ---------- open-app modals ----------
export async function checkPending() {
  if (!signedIn() || modalOpen || host.busy()) return;
  lastPendingCheck = Date.now();
  let p;
  try { p = await api('GET', '/v1/me/pending'); } catch { return; }
  if (modalOpen || host.busy()) return;
  if (p.cheersForMe.length) showCelebratedYou(p.cheersForMe, p.social);
  else if (p.friendBadges.length) showFriendBadges(p.friendBadges, p.social);
  pollInbox();
}

const DECO = `<svg class="kd-deco" viewBox="0 0 390 844" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <path d="M-10 120 C 80 80, 120 200, 210 170 S 330 60, 400 120" fill="none" stroke="rgba(198,244,50,0.35)" stroke-width="5" stroke-linecap="round" stroke-dasharray="2 12"/>
  <path d="M-10 760 C 90 700, 160 820, 260 760 S 360 700, 400 730" fill="none" stroke="rgba(91,211,240,0.35)" stroke-width="5" stroke-linecap="round" stroke-dasharray="2 12"/>
  <circle cx="210" cy="170" r="7" fill="#C6F432"/><circle cx="210" cy="170" r="14" fill="none" stroke="rgba(198,244,50,0.4)" stroke-width="3"/></svg>`;
const CONFETTI = `<svg class="kd-deco" viewBox="0 0 390 844" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <path d="M-10 760 C 90 700, 160 820, 260 760 S 360 700, 400 730" fill="none" stroke="rgba(91,211,240,0.35)" stroke-width="5" stroke-linecap="round" stroke-dasharray="2 12"/>
  ${[[40, 90, 12, '#FFC53D', 20], [120, 58, 9, '#5BD3F0', -15], [208, 122, 12, '#FFFFFF', 40], [300, 80, 11, '#C6F432', -30], [70, 190, 9, '#FF7AB8', 60], [262, 206, 12, '#FFC53D', 10],
    [340, 168, 9, '#FFFFFF', -50], [160, 246, 11, '#C6F432', 25], [30, 300, 9, '#FF7AB8', -20], [330, 290, 11, '#5BD3F0', 35], [90, 640, 9, '#FFFFFF', 15], [290, 676, 12, '#FFC53D', -40], [200, 700, 9, '#C6F432', 30]]
    .map(([x, y, w, c, r]) => `<rect x="${x}" y="${y}" width="${w}" height="${Math.round(w * 0.6)}" rx="2" fill="${c}" transform="rotate(${r} ${x + w / 2} ${y + 3})"/>`).join('')}</svg>`;

function modalShell(inner, deco = DECO) {
  modalOpen = true;
  const m = document.createElement('div');
  m.className = 'soc-modal';
  m.innerHTML = `${deco}${inner}`;
  document.body.appendChild(m);
  return m;
}
function closeModal(m) { m.classList.add('out'); setTimeout(() => m.remove(), 250); modalOpen = false; }
const pipsHTML = (left) => `<span class="kd-pips">${[0, 1, 2].map((k) => `<i class="${k < left ? 'on' : ''}"></i>`).join('')}</span>`;
const bits = () => [[62, 24, 12, 12, '#C6F432', 20, '#6E9A00'], [null, 36, 9, 16, '#5BD3F0', -25, '#1478A0', 66], [96, null, 14, 8, '#FFC53D', 35, '#B98400', null, 20],
  [null, null, 10, 10, '#FF7AB8', 0, '#8E1A55', 92, 30], [36, 112, 8, 14, '#FF7AB8', 10], [null, 128, 13, 9, '#C6F432', -30, null, 36]]
  .map(([l, t, w, h, c, r, sh, rt, b], k) => `<i class="kd-bit" style="${l != null ? `left:${l}px;` : ''}${t != null ? `top:${t}px;` : ''}${rt != null ? `right:${rt}px;` : ''}${b != null ? `bottom:${b}px;` : ''}width:${w}px;height:${h}px;background:${c};transform:rotate(${r}deg);${sh ? `box-shadow:0 2px 0 ${sh};` : ''}animation-delay:${k * 0.05}s"></i>`).join('');

// "Sara earned Half Century — Celebrate?" one card per badge, combo across cards, hold for MEGA.
function showFriendBadges(list, social, onDone) {
  const cards = list.slice(0, 6);
  let i = 0, combo = 0, kudosTotal = 0, sent = 0, megasLeft = social.megasLeft, kudos = social.kudos, streak = social.cheerStreak;
  let reaction = localStorage.getItem('ridemap-reaction');
  if (!REACTS.includes(reaction)) reaction = 'fire';
  const seen = [];
  const m = modalShell('<section class="kd-pop kd-glass"></section>');
  let card = m.querySelector('.kd-pop');

  const render = () => {
    const c = cards[i];
    seen.push({ kind: 'badge', ref: `${c.user.id}:${c.trophyId}` });
    const t = TROPHY_BY_ID[c.trophyId], tier = tierOf(c.trophyId), [ray, glow] = RAYS[tier] || RAYS.gold;
    card.innerHTML = `
      <div class="kd-ribbon pink">NEW BADGE!</div>
      ${cards.length > 1 ? `<span class="kd-count">${i + 1} / ${cards.length}</span>` : ''}
      <button class="kd-x" data-x aria-label="Close">${ic('close', 18)}</button>
      <div class="kd-whopill">${pillAv(c.user)}<span><b>${esc(c.user.displayName)}</b> earned a badge · <i>${ago(c.earnedAt)}</i></span></div>
      <div class="kd-stage" style="--glow:${glow}"><i class="kd-rays" style="--r:300px;--ray:${ray}"></i><i class="kd-glow"></i>
        <span class="tr-medal">${medalSVG(c.trophyId, { size: 200 })}<i class="tr-shine" style="--badge:url(${badgeURL(c.trophyId)})"></i></span></div>
      <h2 class="kd-name">${esc(trophyName(c.trophyId))}</h2>
      <div class="kd-tierline"><span class="kd-tier ${tier}">${TIER_NAMES[tier] || tier}</span><span>${esc(t?.desc || '')}</span></div>
      ${c.firstAvailable ? `<div class="kd-firstpill">${ic('power', 14)}Be the first · +10 Kudos</div>`
        : `<div class="kd-note">${c.cheers ? `${c.cheers} friend${c.cheers > 1 ? 's' : ''} celebrated` : ''}</div>`}
      <div class="kd-reacts" role="group" aria-label="Pick a reaction">${REACTS.map((r) => `<button class="kd-react ${r}${r === reaction ? ' on' : ''}" data-r="${r}" aria-label="${REACT_LABEL[r]}" aria-pressed="${r === reaction}">${reactIcon(r, 28)}</button>`).join('')}</div>
      <button class="kd-btn gold kd-celebrate" data-go><span class="kd-charge"></span><span class="lbl">CELEBRATE ${ic('sparkle', 22)}</span></button>
      <div class="kd-mega"><span>Hold for MEGA</span>${pipsHTML(megasLeft)}<span>${megasLeft} left today</span></div>
      <button class="kd-link" data-later>${i < cards.length - 1 ? 'Next' : 'Not now'}</button>`;
    wireCelebrate();
  };

  const next = () => { i++; if (i < cards.length) render(); else finish(); };
  const finish = () => {
    api('POST', '/v1/seen', seen).catch(() => {});
    if (!sent) { closeModal(m); return onDone?.(); }
    m.querySelector('.kd-deco').outerHTML = CONFETTI;
    card.outerHTML = `<section class="kd-pop kd-glass top-ico">
      <div class="kd-hero-ico"><i class="kd-rays" style="--r:240px;--ray:rgba(198,244,50,.3)"></i><div class="kd-ball">${ic('popper', 58, 'stroke="#4E7A00" stroke-width="0.8" stroke-linejoin="round"')}</div></div>
      <h2 class="kd-big">NICE ONE!</h2>
      <p class="kd-sub">You celebrated ${sent} friend${sent > 1 ? 's' : ''}</p>
      <div class="kd-kudos-line" style="margin-top:16px;--fs:80px"><span class="kd-plus">+<span id="fb-k">0</span></span><span class="kd-plus-u">KUDOS</span></div>
      <div class="kd-stats2">
        <div class="kd-stat"><span class="kd-coin k" style="--c:36px">K</span><div><b>${kudos.toLocaleString('en-US')}</b><span>Total Kudos</span></div></div>
        <div class="kd-stat"><span class="kd-coin fire" style="--c:36px">${ic('fire', 20)}</span><div><b>${streak || 1} day${(streak || 1) > 1 ? 's' : ''}</b><span>Cheer streak</span></div></div></div>
      <button class="kd-btn lime" style="margin-top:24px;font-size:26px" data-x>DONE</button></section>`;
    card = m.querySelector('.kd-pop');
    rollUp(m.querySelector('#fb-k'), 0, kudosTotal, 1000);
    if (sent >= 2) playReaction('party', m.querySelector('.kd-ball'), { mega: sent >= 4 });
  };

  function wireCelebrate() {
    const btn = card.querySelector('[data-go]'), bar = btn.querySelector('.kd-charge'), lbl = btn.querySelector('.lbl');
    let holdStart = 0, raf = null, fired = false, pid = null;
    const reset = () => { btn.classList.remove('holding', 'charged'); bar.style.width = '0'; lbl.innerHTML = `CELEBRATE ${ic('sparkle', 22)}`; };
    const tick = () => {
      const held = performance.now() - holdStart;
      if (held > 250 && megasLeft > 0) {
        const k = Math.min(1, (held - 250) / 1250);
        btn.classList.add('holding');
        bar.style.width = `${Math.round(k * 100)}%`;
        lbl.textContent = k >= 1 ? 'RELEASE FOR MEGA!' : `CHARGING MEGA… ${Math.round(k * 100)}%`;
        btn.classList.toggle('charged', k >= 1);
        if (k >= 1) { navigator.vibrate?.(30); return; }
      }
      raf = requestAnimationFrame(tick);
    };
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); pid = e.pointerId; try { btn.setPointerCapture(pid); } catch { /* old webview */ } holdStart = performance.now(); fired = false; raf = requestAnimationFrame(tick); navigator.vibrate?.(10); });
    const release = async () => {
      if (!holdStart || fired) return;
      cancelAnimationFrame(raf);
      const mega = performance.now() - holdStart >= 1500 && megasLeft > 0;
      holdStart = 0; fired = true;
      await celebrate(mega);
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', () => { cancelAnimationFrame(raf); holdStart = 0; reset(); });
    btn.addEventListener('lostpointercapture', () => { if (holdStart && !fired) release(); });
    btn.addEventListener('pointerleave', () => { if (pid != null && btn.hasPointerCapture?.(pid)) return; if (holdStart && performance.now() - holdStart < 1500) { cancelAnimationFrame(raf); holdStart = 0; reset(); } });
  }

  async function celebrate(mega) {
    const c = cards[i];
    const btn = card.querySelector('[data-go]');
    btn.disabled = true;
    combo++;
    playReaction(reaction, card.querySelector('.tr-medal'), { mega });
    try {
      const r = await api('POST', '/v1/cheers', { ownerId: c.user.id, trophyId: c.trophyId, reaction, mega, combo });
      kudosTotal += r.kudosGained || 0; sent++; kudos = r.kudos ?? kudos; megasLeft = r.megasLeft ?? megasLeft; streak = r.cheerStreak ?? streak;
      const stage = card.querySelector('.kd-stage');
      stage.style.setProperty('--glow', 'rgba(198,244,50,.35)');
      stage.innerHTML = `<i class="kd-rays" style="--r:320px;--from:8deg;--ray:${r.mega ? 'rgba(232,80,220,.35)' : 'rgba(198,244,50,.3)'}"></i><i class="kd-glow"></i>${bits()}
        <div class="kd-reward"><div class="kd-chips">${r.first ? `<span class="kd-chip first">${ic('power', 12)}FIRST!</span>` : ''}${r.mega ? '<span class="kd-chip mega">MEGA ×2</span>' : ''}${combo > 1 ? `<span class="kd-chip combo">COMBO ×${combo}</span>` : ''}</div>
          <span class="kd-plus">+${r.kudosGained || 0}</span><span class="kd-plus-u">KUDOS</span></div>`;
      btn.classList.remove('holding', 'charged', 'gold');
      btn.classList.add(r.mega ? 'purple' : 'sent-lime');
      btn.querySelector('.kd-charge').style.width = '0';
      btn.querySelector('.lbl').innerHTML = `${ic('check', 24)}${r.mega ? 'MEGA SENT!' : 'SENT!'}`;
      card.querySelector('.kd-mega').innerHTML = `<span>Hold for MEGA</span>${pipsHTML(megasLeft)}<span>${megasLeft} left today</span>`;
      afterCheer(r);
    } catch (e) { host.toast(`Couldn’t send — ${e.message}`); }
    setTimeout(next, 1700);
  }

  m.addEventListener('click', (e) => {
    const r = e.target.closest('[data-r]');
    if (r) {
      reaction = r.dataset.r; localStorage.setItem('ridemap-reaction', reaction);
      card.querySelectorAll('[data-r]').forEach((b) => { b.classList.toggle('on', b === r); b.setAttribute('aria-pressed', b === r); });
      navigator.vibrate?.(8);
      return;
    }
    if (e.target.closest('[data-later]')) return next();
    if (e.target.closest('[data-x]')) {
      if (card.querySelector('[data-go]')) api('POST', '/v1/seen', seen).catch(() => {});
      closeModal(m); return onDone?.();
    }
  });
  render();
}

// "Ali celebrated your Half Century" — the cheerer pops in, Kudos roll up, progress to the next Team Spirit badge.
function showCelebratedYou(groups, social) {
  let gi = 0;
  const m = modalShell('<section class="kd-pop kd-glass" style="padding-top:36px"></section>');
  const card = m.querySelector('.kd-pop');
  const render = () => {
    const g = groups[gi];
    const cheers = g.cheers;
    const lead = cheers.find((c) => c.mega) || cheers[cheers.length - 1];
    const others = g.total - 1;
    const kudos = cheers.reduce((s, c) => s + (c.mega ? 20 : 10), 0);
    const notBack = cheers.filter((c) => g.notFollowedBack.includes(c.user.id));
    const prog = nextCrowdTier();
    card.innerHTML = `
      <div class="kd-ribbon lime">CELEBRATION!</div>
      ${groups.length > 1 ? `<span class="kd-count">${gi + 1} / ${groups.length}</span>` : ''}
      <button class="kd-x" data-x aria-label="Close">${ic('close', 18)}</button>
      <h2 class="kd-cy-title">Your friends celebrated you</h2>
      <div class="kd-cy-stage"><i class="kd-rays" style="--r:260px;--ray:rgba(232,80,220,.3)"></i>
        <div class="kd-cy-av">${av(lead.user, 86)}${lead.mega ? '<span class="kd-chip mega">MEGA</span>' : ''}
          <span class="kd-coin ${reactCoin(lead.reaction)}" style="--c:36px" aria-label="${REACT_LABEL[lead.reaction] || ''} reaction">${reactIcon(lead.reaction, 18)}</span></div></div>
      <p class="kd-cy-text"><b>${esc(lead.user.displayName)}</b>${others > 0 ? ` and <b>${others} other${others > 1 ? 's' : ''}</b>` : ''} celebrated your <b class="gold">${esc(trophyName(g.trophyId))}</b></p>
      <div class="kd-kudos-line" style="margin-top:6px;--fs:68px"><span class="kd-plus">+<span id="cy-k">0</span></span><span class="kd-plus-u" style="font-size:26px">KUDOS</span></div>
      ${prog ? `<div class="kd-progress"><div><div class="top"><span>Next: <b>${esc(prog.name)}</b></span><span><b>${prog.value}</b>/${prog.target}</span></div>
          <div class="kd-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${prog.target}" aria-valuenow="${prog.value}"><i style="width:${Math.max(6, Math.round(prog.value / prog.target * 100))}%"></i></div></div>
        <div class="kd-lock">${ic('lock', 20)}</div></div>` : ''}
      <div class="kd-actions">
        ${notBack.length ? `<button class="kd-btn lime" data-followback="${notBack.map((c) => c.user.id).join(',')}">${ic('follow', 20)}FOLLOW BACK</button>
          <button class="kd-btn ghost" data-share="${g.trophyId}" data-n="${g.total}">${ic('share', 18)}SHARE</button>`
        : `<button class="kd-btn lime" data-share="${g.trophyId}" data-n="${g.total}">${ic('share', 20)}SHARE</button>`}</div>
      <button class="kd-link" style="margin-top:10px" data-next>${gi < groups.length - 1 ? 'Next' : 'Done'}</button>`;
    rollUp(card.querySelector('#cy-k'), 0, kudos, 1200);
    setTimeout(() => playReaction(lead.reaction, card.querySelector('.kd-cy-av'), { mega: lead.mega }), 500);
  };
  const finish = () => {
    api('POST', '/v1/seen', groups.map((g) => ({ kind: 'cheers', ref: g.trophyId }))).catch(() => {});
    closeModal(m);
    refreshMe();
  };
  m.addEventListener('click', async (e) => {
    if (e.target.closest('[data-x]')) return finish();
    if (e.target.closest('[data-next]')) { gi++; return gi < groups.length ? render() : finish(); }
    const fb = e.target.closest('[data-followback]');
    if (fb) {
      for (const id of fb.dataset.followback.split(',')) await api('POST', `/v1/follows/${id}`).catch(() => {});
      fb.innerHTML = `${ic('check', 20)}FOLLOWING`; fb.disabled = true; navigator.vibrate?.(20);
    }
    const sh = e.target.closest('[data-share]');
    if (sh) host.shareTrophy(sh.dataset.share, sh, { celebratedBy: Number(sh.dataset.n) });
  });
  render();
}

function nextCrowdTier() {
  const prog = me?.socialProgress;
  if (!prog) return { value: 1, target: 10, name: TROPHY_BY_ID['crowd-10']?.name || 'Crowd Favourite' };
  for (const id of ['crowd-10', 'crowd-50', 'crowd-200', 'crowd-1000']) {
    const p = prog[id];
    if (p && p.value < p.target) return { ...p, name: TROPHY_BY_ID[id].name };
  }
  return null;
}

// deep link: ridemap://u/<handle> or ?u=<handle>
export function openProfileLink(handle) {
  if (!handle) return;
  if (!signedIn()) { host.openSheet('social:setup'); host.toast(`Create your profile to follow @${handle}`); return; }
  host.openSheet(`social:user:${handle.toLowerCase()}`);
}
export const socialTrophyIds = TROPHIES.filter((t) => t.family === 'team').map((t) => t.id);

// shared with groups-ui.js
export { esc, ago, ic, av };
export const openJoin = (code) => groups.openJoin(code);

// pull-to-refresh hook: fresh profile, inbox and group/challenge data
export async function refreshAll() {
  if (!signedIn()) return;
  await Promise.all([refreshMe(), groups.clearCache(), pollInbox()]).catch(() => {});
}
