// Friends + celebrations UI: profile setup, my profile (QR / share / lists), friend profiles,
// and the two open-app modals ("friends earned badges → Celebrate", "your friends celebrated you").
import { api, account, signedIn, register, recover, handleAvailable, updateLocalProfile, queueRides, queueTrophies, flush, SHARE_BASE } from './api.js';
import { TROPHY_BY_ID, TROPHIES } from './awards.js';
import { medalSVG, badgeURL, RIBBONS, TIER_NAMES } from './medals.js';
import { playReaction, rollUp, REACTION_EMOJI } from './fx.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const AVATARS = ['🚲', '🚴', '🚵', '🦊', '🐯', '🦁', '🐼', '🐸', '🦄', '🐺', '🦅', '⚡', '🔥', '🌙', '🌵', '🍉'];
const ago = (t) => {
  const s = (Date.now() - new Date(t).getTime()) / 1000;
  return s < 90 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
};
const trophyName = (id) => TROPHY_BY_ID[id]?.name || id;
const av = (u, size = 44) => `<span class="av" style="--s:${size}px">${esc(u?.avatar || '🚲')}</span>`;

let host = null;            // callbacks from app.js
let me = null;              // last /v1/me
let modalOpen = false;
let lastPendingCheck = 0;

export function initSocial(h) {
  host = h;
  if (signedIn()) refreshMe();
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
    return `<h3 class="act-h">Friends</h3><div class="soc-cta">
      <div class="soc-cta-art">🎉🚴🏆</div>
      <b>Ride with friends</b><span>Follow friends, celebrate their badges, earn Kudos and compete.</span>
      <button class="soc-btn primary" data-act="soc-setup">Create your profile</button>
      <button class="act-link" data-act="soc-recover">I already have a profile</button></div>`;
  }
  const a = account(), s = me?.social;
  return `<h3 class="act-h">Friends</h3><button class="soc-me" data-act="soc-me">
    ${av(a, 52)}<div class="soc-me-main"><b>${esc(a.displayName)}</b><span>@${esc(a.handle)}</span></div>
    <div class="soc-me-stats"><div><b>${s ? s.kudos.toLocaleString('en-US') : '–'}</b><span>Kudos</span></div>
      <div><b>${s?.cheerStreak ? '💛 ' + s.cheerStreak : '–'}</b><span>Cheer streak</span></div>
      <div><b>${me ? me.followers : '–'}</b><span>Followers</span></div></div></button>`;
}

// ---------- views inside the Activity sheet ----------
export const isSocialView = (v) => v.startsWith('social:');

export async function renderSocialView(el, v, setTitle) {
  const [, kind, arg] = v.match(/^social:([a-z]+):?(.*)$/) || [];
  if (kind === 'setup') { setTitle('Your profile'); el.innerHTML = setupHTML(); return wireSetup(el); }
  if (kind === 'recover') { setTitle('Restore profile'); el.innerHTML = recoverHTML(); return; }
  if (kind === 'code') { setTitle('Save your code'); el.innerHTML = codeHTML(arg); return; }
  el.innerHTML = '<div class="soc-loading"><i></i></div>';
  try {
    if (kind === 'me') { setTitle('Friends'); await refreshMe(); el.innerHTML = await meHTML(); drawQR(el); }
    else if (kind === 'user') { const p = await api('GET', `/v1/users/${encodeURIComponent(arg)}`); setTitle(''); el.innerHTML = userHTML(p); }
  } catch (e) {
    el.innerHTML = `<div class="empty">${e.status === 404 ? 'User not found.' : `Couldn’t reach RideMap online.<br><small>${esc(e.message)}</small>`}</div>`;
  }
}

function setupHTML() {
  return `<div class="soc-form">
    <div class="soc-av-pick">${AVATARS.map((e, i) => `<button class="${i === 0 ? 'on' : ''}" data-av="${e}">${e}</button>`).join('')}</div>
    <label>Name<input id="soc-name" maxlength="40" placeholder="Your name" autocomplete="name"></label>
    <label>Username<div class="soc-handle"><span>@</span><input id="soc-handle" maxlength="20" placeholder="username" autocapitalize="none" autocomplete="off" spellcheck="false"></div>
      <small id="soc-handle-msg">Letters, numbers, _ and . (3–20)</small></label>
    <button class="soc-btn primary" data-act="soc-create">Create profile</button>
    <p class="soc-fine">Your rides stay on your phone. Friends only see ride totals (distance, time, climb) and your badges — never your GPS route.</p></div>`;
}
function wireSetup(el) {
  const inp = el.querySelector('#soc-handle'), msg = el.querySelector('#soc-handle-msg');
  let t = null;
  inp.addEventListener('input', () => {
    inp.value = inp.value.toLowerCase().replace(/[^a-z0-9_.]/g, '');
    clearTimeout(t);
    if (inp.value.length < 3) { msg.textContent = 'Letters, numbers, _ and . (3–20)'; msg.className = ''; return; }
    t = setTimeout(async () => {
      try { const r = await handleAvailable(inp.value); msg.textContent = r.available ? `@${inp.value} is available ✓` : 'Taken — try another'; msg.className = r.available ? 'ok' : 'bad'; } catch { /* offline */ }
    }, 350);
  });
  el.querySelector('#soc-name').addEventListener('input', (e) => {
    if (!inp.dataset.touched && !inp.value) inp.placeholder = e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, '').slice(0, 20) || 'username';
  });
  inp.addEventListener('keydown', () => { inp.dataset.touched = 1; });
}
function recoverHTML() {
  return `<div class="soc-form">
    <p class="soc-fine">Moving to a new phone? Enter your username and the recovery code you saved when you created your profile.</p>
    <label>Username<div class="soc-handle"><span>@</span><input id="rec-handle" autocapitalize="none" autocomplete="off"></div></label>
    <label>Recovery code<input id="rec-code" placeholder="XXXX-XXXX-XXXX" autocapitalize="characters" autocomplete="off"></label>
    <button class="soc-btn primary" data-act="soc-do-recover">Restore</button></div>`;
}
function codeHTML(code) {
  return `<div class="soc-form center">
    <div class="soc-code-art">🔑</div>
    <b class="soc-big">Save your recovery code</b>
    <p class="soc-fine">It’s the only way to move your profile to a new phone. We show it once.</p>
    <div class="soc-code">${esc(code)}</div>
    <button class="soc-btn" data-act="soc-copy" data-text="${esc(code)}">Copy code</button>
    <button class="soc-btn primary" data-act="soc-me">I saved it</button></div>`;
}

async function meHTML() {
  const a = account(), s = me.social;
  const [following, followers] = await Promise.all([api('GET', '/v1/me/following'), api('GET', '/v1/me/followers')]);
  const link = `${SHARE_BASE}/u/${a.handle}`;
  const row = (u) => `<button class="soc-row" data-user="${esc(u.handle)}">${av(u, 40)}<div><b>${esc(u.displayName)}</b><span>@${esc(u.handle)}${u.followsMe && u.isFollowing ? ' · Friend' : u.followsMe ? ' · Follows you' : ''}</span></div>
    ${u.isFollowing ? '' : `<span class="soc-chip" data-act="soc-follow" data-id="${u.id}">Follow back</span>`}</button>`;
  return `<div class="soc-profile">
      ${av(a, 84)}<h2>${esc(a.displayName)}</h2><span class="soc-handle-tag">@${esc(a.handle)}</span>
      <div class="soc-stats"><div><b>${s.kudos.toLocaleString('en-US')}</b><span>Kudos</span></div><div><b>${s.cheerStreak ? '💛 ' + s.cheerStreak : '0'}</b><span>Cheer streak</span></div>
        <div><b>${me.followers}</b><span>Followers</span></div><div><b>${me.following}</b><span>Following</span></div></div>
    </div>
    <div class="soc-share"><div class="soc-qr" data-link="${esc(link)}"></div>
      <div><b>Add friends</b><span>Friends scan this or open your link to follow you.</span>
      <button class="soc-btn" data-act="soc-share-link" data-link="${esc(link)}">Share my link</button></div></div>
    <div class="soc-search"><input id="soc-q" placeholder="Find friends by @username or name" autocapitalize="none" autocomplete="off"><div id="soc-results"></div></div>
    <h3 class="act-h">Following · ${following.users.length}</h3>
    <div class="soc-list">${following.users.map(row).join('') || '<div class="soc-empty">Follow friends to see their badges and celebrate them.</div>'}</div>
    <h3 class="act-h">Followers · ${followers.users.length}</h3>
    <div class="soc-list">${followers.users.map(row).join('') || '<div class="soc-empty">Share your link so friends can follow you.</div>'}</div>
    <label class="soc-toggle"><span>Pause celebration pop-ups</span><input type="checkbox" id="soc-pause" ${me.user.celebrationsPaused ? 'checked' : ''}></label>`;
}
function drawQR(el) {
  const box = el.querySelector('.soc-qr');
  if (!box || !window.qrcode) return;
  const qr = window.qrcode(0, 'M'); qr.addData(box.dataset.link); qr.make();
  box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

function userHTML(p) {
  const u = p.user;
  const earned = p.trophies.filter((t) => TROPHY_BY_ID[t.id]);
  return `<div class="soc-profile">
      ${av(u, 84)}<h2>${esc(u.displayName)}</h2><span class="soc-handle-tag">@${esc(u.handle)}${p.followsMe ? ' · Follows you' : ''}</span>
      <div class="soc-stats"><div><b>${p.kudos.toLocaleString('en-US')}</b><span>Kudos</span></div><div><b>${earned.length}</b><span>Badges</span></div>
        <div><b>${p.followers}</b><span>Followers</span></div><div><b>${p.following}</b><span>Following</span></div></div>
      ${u.id === account()?.userId ? '' : `<button class="soc-btn ${p.isFollowing ? '' : 'primary'}" data-act="${p.isFollowing ? 'soc-unfollow' : 'soc-follow'}" data-id="${u.id}" data-handle="${esc(u.handle)}">
        ${p.isFollowing ? 'Following ✓' : p.followsMe ? 'Follow back' : 'Follow'}</button>`}
    </div>
    <h3 class="act-h">Badges · ${earned.length}</h3>
    <div class="aw-grid">${earned.map((t) => `<button class="aw-cell" data-act="soc-cheer-quick" data-owner="${u.id}" data-trophy-id="${t.id}" data-done="${t.cheeredByMe ? 1 : 0}">
      ${medalSVG(t.id, { size: 84 })}<b>${esc(trophyName(t.id))}</b><span>${t.cheeredByMe ? '🎉 Celebrated' : t.cheers ? `${t.cheers} 🎉 · tap to celebrate` : 'Tap to celebrate'}</span></button>`).join('') || '<div class="soc-empty">No badges yet.</div>'}</div>
    ${u.id === account()?.userId ? '' : `<button class="act-link danger" data-act="soc-block" data-id="${u.id}">Block @${esc(u.handle)}</button>`}`;
}

// ---------- clicks inside the sheet ----------
export async function onSocialClick(t) {
  const act = t.dataset.act;
  if (t.dataset.user && !act) { host.openView(`social:user:${t.dataset.user}`); return true; }
  if (!act?.startsWith('soc-')) return false;
  const run = async (fn) => { t.classList.add('busy'); try { await fn(); } catch (e) { host.toast(e.code === 'handle_taken' ? 'That username is taken.' : `Couldn’t do that — ${e.message}`); } finally { t.classList.remove('busy'); } };
  switch (act) {
    case 'soc-setup': host.openView('social:setup'); break;
    case 'soc-recover': host.openView('social:recover'); break;
    case 'soc-me': host.openView('social:me', { replace: true }); break;
    case 'soc-create': await run(async () => {
      const root = t.closest('.soc-form');
      const displayName = root.querySelector('#soc-name').value.trim();
      const hIn = root.querySelector('#soc-handle');
      const handle = hIn.value || hIn.placeholder;
      if (!displayName) return host.toast('Add your name.');
      if (!/^[a-z0-9_.]{3,20}$/.test(handle)) return host.toast('Username: 3–20 letters, numbers, _ or .');
      const avatar = root.querySelector('.soc-av-pick .on')?.dataset.av || '🚲';
      const r = await register({ displayName, handle, avatar });
      queueRides(host.rides()); queueTrophies(host.awards().earned); flush();
      host.openView(`social:code:${r.recoveryCode}`, { replace: true });
    }); break;
    case 'soc-do-recover': await run(async () => {
      const root = t.closest('.soc-form');
      const r = await recover({ handle: root.querySelector('#rec-handle').value.trim().toLowerCase(), recoveryCode: root.querySelector('#rec-code').value });
      queueRides(host.rides()); queueTrophies(host.awards().earned); flush();
      host.openView(`social:code:${r.recoveryCode}`, { replace: true });
      host.toast('Welcome back! Here is your NEW recovery code.');
    }); break;
    case 'soc-copy': await navigator.clipboard?.writeText(t.dataset.text).catch(() => {}); host.toast('Copied.'); break;
    case 'soc-share-link': await run(async () => {
      const text = `Follow me on RideMap 🚴 ${t.dataset.link}`;
      if (host.native) await host.native.share.share({ title: 'RideMap', text, url: t.dataset.link });
      else if (navigator.share) await navigator.share({ title: 'RideMap', text, url: t.dataset.link }).catch(() => {});
      else { await navigator.clipboard?.writeText(t.dataset.link); host.toast('Link copied.'); }
    }); break;
    case 'soc-follow': await run(async () => { await api('POST', `/v1/follows/${t.dataset.id}`); host.toast('Following ✓'); host.rerender(); }); break;
    case 'soc-unfollow': await run(async () => { if (!confirm('Unfollow?')) return; await api('DELETE', `/v1/follows/${t.dataset.id}`); host.rerender(); }); break;
    case 'soc-block': await run(async () => { if (!confirm('Block this user? They won’t see you and you won’t see them.')) return; await api('POST', `/v1/blocks/${t.dataset.id}`); host.back(); }); break;
    case 'soc-cheer-quick': {
      if (t.dataset.done === '1') { host.toast('You already celebrated this one 🎉'); break; }
      await run(async () => {
        const r = await api('POST', '/v1/cheers', { ownerId: t.dataset.owner, trophyId: t.dataset.trophyId, reaction: 'party' });
        playReaction('party', t.querySelector('.medal'));
        t.dataset.done = '1'; t.querySelector('span').textContent = '🎉 Celebrated';
        if (r.kudosGained) host.toast(`+${r.kudosGained} Kudos${r.first ? ' · ⚡ First!' : ''}`);
        afterCheer(r);
      });
      break;
    }
    default: return false;
  }
  return true;
}

export function onSocialInput(e) {
  if (e.target.id === 'soc-q') {
    clearTimeout(onSocialInput._t);
    const q = e.target.value.trim();
    onSocialInput._t = setTimeout(async () => {
      const box = document.getElementById('soc-results');
      if (!box) return;
      if (q.length < 2) { box.innerHTML = ''; return; }
      try {
        const r = await api('GET', `/v1/users?q=${encodeURIComponent(q)}`);
        box.innerHTML = r.users.map((u) => `<button class="soc-row" data-user="${esc(u.handle)}">${av(u, 36)}<div><b>${esc(u.displayName)}</b><span>@${esc(u.handle)}</span></div>
          ${u.isFollowing ? '<span class="soc-chip off">Following</span>' : `<span class="soc-chip" data-act="soc-follow" data-id="${u.id}">Follow</span>`}</button>`).join('') || '<div class="soc-empty">No one found.</div>';
      } catch { /* offline */ }
    }, 300);
  }
  if (e.target.id === 'soc-pause') api('PATCH', '/v1/me', { celebrationsPaused: e.target.checked }).catch(() => {});
  const avBtn = e.target.closest?.('[data-av]');
  if (avBtn) { avBtn.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === avBtn)); }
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
      i.kind === 'badge' ? [`${i.from.avatar} ${i.from.displayName} earned ${i.trophyIds.length > 1 ? `${i.trophyIds.length} awards` : trophyName(i.trophyIds[0])} 🏅`, 'Open RideMap to celebrate'] :
      i.kind === 'cheer' ? [`${REACTION_EMOJI[i.reaction] || '🎉'} ${i.from.displayName} celebrated your ${trophyName(i.trophyId)}${i.mega ? ' — MEGA!' : ''}`, 'Tap to see who cheered'] :
      i.kind === 'follow' ? [`${i.from.avatar} ${i.from.displayName} started following you`, i.followBack ? 'Follow back to celebrate each other' : ''] :
      i.kind === 'trophy' ? [`New award: ${i.trophyIds.map(trophyName).join(', ')} 🏅`, 'Team Spirit'] : null).filter(Boolean);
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

function modalShell(inner, cls = '') {
  modalOpen = true;
  const m = document.createElement('div');
  m.className = `soc-modal ${cls}`;
  m.innerHTML = `<div class="soc-modal-card glass">${inner}</div>`;
  document.body.appendChild(m);
  return m;
}
function closeModal(m) { m.classList.add('out'); setTimeout(() => m.remove(), 250); modalOpen = false; }

// "Sara earned Half Century — Celebrate?" one card per badge, swipe through, combo counter.
function showFriendBadges(list, social) {
  const cards = list.slice(0, 6);
  let i = 0, combo = 0, kudosTotal = 0, megasLeft = social.megasLeft, kudos = social.kudos, streak = social.cheerStreak;
  let reaction = localStorage.getItem('ridemap-reaction') || 'party';
  const seen = [];
  const m = modalShell('<div class="fb-body"></div>', 'fb');
  const body = m.querySelector('.fb-body');

  const render = () => {
    const c = cards[i];
    seen.push({ kind: 'badge', ref: `${c.user.id}:${c.trophyId}` });
    const t = TROPHY_BY_ID[c.trophyId];
    body.innerHTML = `
      <div class="fb-top"><span class="fb-count">${cards.length > 1 ? `${i + 1} / ${cards.length}` : 'New badge'}</span>
        ${combo > 1 ? `<span class="fb-combo">×${combo} combo!</span>` : ''}<button class="fb-x" data-x>✕</button></div>
      <div class="fb-who">${av(c.user, 34)}<div><b>${esc(c.user.displayName)}</b> earned a badge<span>${ago(c.earnedAt)}</span></div></div>
      <div class="fb-stage" style="--glow:${RIBBONS[t?.family]?.[0] || '#fa114f'}"><span class="tr-medal">${medalSVG(c.trophyId, { size: 190 })}<i class="tr-shine" style="--badge:url(${badgeURL(c.trophyId)})"></i></span></div>
      <div class="fb-name">${esc(trophyName(c.trophyId))}</div>
      <div class="fb-desc">${esc(t?.desc || '')}${t ? ` · ${TIER_NAMES[t.tier]}` : ''}</div>
      <div class="fb-meta">${c.firstAvailable ? '<span class="fb-first">⚡ Be the first · +10 Kudos</span>' : c.cheers ? `<span>${c.cheers} friend${c.cheers > 1 ? 's' : ''} celebrated</span>` : ''}</div>
      <div class="fb-reactions">${Object.entries(REACTION_EMOJI).map(([k, e]) => `<button class="${k === reaction ? 'on' : ''}" data-r="${k}">${e}</button>`).join('')}</div>
      <button class="fb-celebrate" data-go><svg viewBox="0 0 120 120" class="fb-charge"><circle cx="60" cy="60" r="54"/></svg>
        <span class="fb-go-label">Celebrate ${REACTION_EMOJI[reaction]}</span></button>
      <div class="fb-hint">${megasLeft > 0 ? `Hold for MEGA · ${megasLeft} left today` : 'No MEGAs left today'}</div>
      <button class="fb-later" data-later>${i < cards.length - 1 ? 'Later' : 'Not now'}</button>
      <div class="fb-reward hidden"></div>`;
    wireCelebrate();
  };

  const next = () => {
    i++;
    if (i < cards.length) render(); else finish();
  };
  const finish = () => {
    api('POST', '/v1/seen', seen).catch(() => {});
    if (!kudosTotal) return closeModal(m);
    body.innerHTML = `<div class="fb-summary"><div class="fb-sum-art">${REACTION_EMOJI[reaction]}</div>
      <b>Nice! You celebrated ${combo} friend${combo > 1 ? 's' : ''}</b>
      <div class="fb-sum-kudos">+<span id="fb-k">0</span> Kudos</div>
      <div class="fb-sum-line">Total <b>${kudos.toLocaleString('en-US')}</b> Kudos${streak ? ` · 💛 ${streak}-day cheer streak` : ''}</div>
      <button class="soc-btn primary" data-x>Done</button></div>`;
    rollUp(body.querySelector('#fb-k'), 0, kudosTotal, 1000);
    if (combo >= 2) playReaction('party', body.querySelector('.fb-sum-art'), { mega: combo >= 4 });
  };

  function wireCelebrate() {
    const btn = body.querySelector('[data-go]'), ring = btn.querySelector('circle');
    let holdStart = 0, raf = null, fired = false;
    const C = 2 * Math.PI * 54;
    ring.style.strokeDasharray = `${C}`; ring.style.strokeDashoffset = `${C}`;
    const tick = () => {
      const k = Math.min(1, (performance.now() - holdStart) / 1500);
      ring.style.strokeDashoffset = `${C * (1 - k)}`;
      btn.classList.toggle('charged', k >= 1 && megasLeft > 0);
      if (k >= 1 && megasLeft > 0) btn.querySelector('.fb-go-label').textContent = `MEGA ${REACTION_EMOJI[reaction]}`;
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); holdStart = performance.now(); fired = false; raf = requestAnimationFrame(tick); navigator.vibrate?.(10); });
    const release = async () => {
      if (!holdStart || fired) return;
      cancelAnimationFrame(raf);
      const mega = performance.now() - holdStart >= 1500 && megasLeft > 0;
      holdStart = 0; fired = true;
      await celebrate(mega);
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointerleave', () => { if (holdStart && performance.now() - holdStart < 1500) { cancelAnimationFrame(raf); holdStart = 0; ring.style.strokeDashoffset = `${C}`; } });
  }

  async function celebrate(mega) {
    const c = cards[i];
    const btn = body.querySelector('[data-go]');
    btn.disabled = true;
    combo++;
    playReaction(reaction, body.querySelector('.tr-medal'), { mega });
    try {
      const r = await api('POST', '/v1/cheers', { ownerId: c.user.id, trophyId: c.trophyId, reaction, mega, combo });
      kudosTotal += r.kudosGained || 0; kudos = r.kudos ?? kudos; megasLeft = r.megasLeft ?? megasLeft; streak = r.cheerStreak ?? streak;
      const rw = body.querySelector('.fb-reward');
      rw.innerHTML = `<b>+${r.kudosGained || 0} Kudos</b>${r.first ? '<span class="fb-first">⚡ First!</span>' : ''}${r.mega ? '<span class="fb-mega">MEGA</span>' : ''}${combo > 1 ? `<span class="fb-combo">×${combo}</span>` : ''}`;
      rw.classList.remove('hidden');
      afterCheer(r);
    } catch (e) { host.toast(`Couldn’t send — ${e.message}`); }
    setTimeout(next, reaction === 'rocket' ? 1700 : 1300);
  }

  m.addEventListener('click', (e) => {
    const r = e.target.closest('[data-r]');
    if (r) {
      reaction = r.dataset.r; localStorage.setItem('ridemap-reaction', reaction);
      body.querySelectorAll('[data-r]').forEach((b) => b.classList.toggle('on', b === r));
      body.querySelector('.fb-go-label').textContent = `Celebrate ${REACTION_EMOJI[reaction]}`;
      navigator.vibrate?.(8);
      return;
    }
    if (e.target.closest('[data-later]')) return next();
    if (e.target.closest('[data-x]')) { if (!body.querySelector('.fb-summary')) api('POST', '/v1/seen', seen).catch(() => {}); return closeModal(m); }
  });
  render();
}

// "Ali and 2 others celebrated your Half Century" — avatars pop in, Kudos roll up.
function showCelebratedYou(groups, social) {
  let gi = 0;
  const m = modalShell('<div class="cy-body"></div>', 'cy');
  const body = m.querySelector('.cy-body');
  const render = () => {
    const g = groups[gi];
    const cheers = g.cheers;
    const lead = cheers[cheers.length - 1];
    const others = g.total - 1;
    const strongest = cheers.find((c) => c.mega) || lead;
    const kudos = cheers.reduce((s, c) => s + (c.mega ? 20 : 10), 0);
    const notBack = cheers.filter((c) => g.notFollowedBack.includes(c.user.id));
    const prog = nextCrowdTier();
    body.innerHTML = `
      <div class="fb-top"><span class="fb-count">${groups.length > 1 ? `${gi + 1} / ${groups.length}` : 'Celebration!'}</span><button class="fb-x" data-x>✕</button></div>
      <div class="cy-title">Your friends celebrated you ${REACTION_EMOJI[strongest.reaction]}</div>
      <div class="fb-stage earned" style="--glow:${RIBBONS[TROPHY_BY_ID[g.trophyId]?.family]?.[0] || '#ffd60a'}"><span class="tr-medal">${medalSVG(g.trophyId, { size: 170 })}<i class="tr-shine" style="--badge:url(${badgeURL(g.trophyId)})"></i></span></div>
      <div class="cy-avatars">${cheers.slice(-8).map((c, k) => `<span class="cy-av" style="animation-delay:${0.35 + k * 0.18}s">${av(c.user, 46)}<i>${REACTION_EMOJI[c.reaction]}</i>${c.first ? '<em>⚡</em>' : ''}${c.mega ? '<u>MEGA</u>' : ''}</span>`).join('')}</div>
      <div class="cy-text"><b>${esc(lead.user.displayName)}</b>${others > 0 ? ` and <b>${others} other${others > 1 ? 's' : ''}</b>` : ''} celebrated your <b>${esc(trophyName(g.trophyId))}</b></div>
      <div class="cy-kudos">+<span id="cy-k">0</span> Kudos</div>
      ${prog ? `<div class="cy-prog"><span>${prog.value} / ${prog.target} to <b>${esc(prog.name)}</b></span><i class="aw-bar"><b style="width:${Math.round(prog.value / prog.target * 100)}%"></b></i></div>` : ''}
      <div class="cy-actions">
        ${notBack.length ? `<button class="soc-btn primary" data-followback="${notBack.map((c) => c.user.id).join(',')}">Follow back ${notBack.length === 1 ? esc(notBack[0].user.displayName) : notBack.length}</button>` : ''}
        <button class="soc-btn" data-share="${g.trophyId}" data-n="${g.total}">Share</button>
        <button class="soc-btn ${notBack.length ? '' : 'primary'}" data-next>${gi < groups.length - 1 ? 'Next' : 'Done'}</button></div>`;
    rollUp(body.querySelector('#cy-k'), 0, kudos, 1200);
    setTimeout(() => playReaction(strongest.reaction, body.querySelector('.tr-medal'), { mega: strongest.mega }), 500);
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
      fb.textContent = 'Following ✓'; fb.disabled = true; navigator.vibrate?.(20);
    }
    const sh = e.target.closest('[data-share]');
    if (sh) host.shareTrophy(sh.dataset.share, sh, { celebratedBy: Number(sh.dataset.n) });
  });
  render();
}

function nextCrowdTier() {
  const prog = me?.socialProgress;
  if (!prog) return null;
  for (const id of ['crowd-10', 'crowd-50', 'crowd-200', 'crowd-1000']) {
    const p = prog[id];
    if (p && p.value < p.target) return { ...p, value: p.value, name: TROPHY_BY_ID[id].name };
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
