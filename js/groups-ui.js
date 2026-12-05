// Groups, leaderboards and challenges UI (inside the Activity sheet, "Kudos" skin).
// Views (sheetView = 'social:<kind>:<arg>'): gnew · gjoin[:code] · group:<id> · cnew:<groupId|friends> · chal:<id> · challenges
import { api, account, signedIn } from './api.js';
import { esc, ago, ic, av } from './social-ui.js';

let host = null;
let cache = (() => { try { return JSON.parse(localStorage.getItem('ridemap-groups')) || null; } catch { return null; } })(); // { groups, challenges, at }
let refreshing = null;
let presets = null;
let gtab = {};               // group id → tab
let lbState = { period: 'week', metric: 'km' };
let draft = null;            // challenge being created

export function initGroups(h) { host = h; if (signedIn()) refresh(); }

export function refresh() {
  if (!signedIn()) return Promise.resolve(null);
  if (refreshing) return refreshing;
  refreshing = Promise.all([api('GET', '/v1/groups'), api('GET', '/v1/challenges')])
    .then(([g, c]) => {
      cache = { groups: g.groups, challenges: c.challenges, at: Date.now() };
      localStorage.setItem('ridemap-groups', JSON.stringify(cache));
      host?.rerenderHome?.();
      return cache;
    })
    .catch((e) => { console.warn('groups', e.message); return null; })
    .finally(() => { refreshing = null; });
  return refreshing;
}

// ---------- small helpers ----------
const G = { // extra icons (24×24, stroked)
  plus: 'M12 5v14M5 12h14', road: 'M7 21 10 3M17 21 14 3M12 6v2M12 11v2M12 16v2', calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5',
  mountain: 'M2 20 9 7l4 6 3-4 6 11z', compass: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM15.5 8.5l-2 5-5 2 2-5z', sun: 'M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5', clock: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 7v5l3 2', crown: 'M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z',
  door: 'M14 3H6v18h8M10 12h11M18 9l3 3-3 3', ticket: 'M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v8a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2zM9 6v12',
  feed: 'M4 6h16M4 12h16M4 18h10', chart: 'M5 20V10M12 20V4M19 20v-7', swords: 'M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2M9.5 6.5 14 2h3v3l-4.5 4.5M5 14l-2 2 4 4 2-2',
  power: 'M13 2 4 14h7l-1 8 9-12h-7l1-8z', trophy: 'M7 3h10v6a5 5 0 0 1-10 0V3zM5 5H3v1a3 3 0 0 0 3 3M19 5h2v1a3 3 0 0 1-3 3M12 14v4M8 21h8M9 18h6',
  people: 'M9 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM1.5 21c0-4.2 3.3-6.5 7.5-6.5s7.5 2.3 7.5 6.5M16 4.2a4 4 0 0 1 0 7.6M18 14.5c2.6.8 4.5 2.8 4.5 6.5', bike: 'M6 13.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM18 13.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM6 17l4-8h5l3 8M10 9h-2M15 9l1-3h2',
  check: 'M5 12.5l4.5 4.5L19 7.5', x: 'M6 6l12 12M18 6 6 18', share: 'M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M12 3v13M7 8l5-5 5 5', copy: 'M11 9h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM5 15V5a2 2 0 0 1 2-2h8',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
};
const gi = (name, size = 20, sw = 2.4) => `<svg class="kd-ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${G[name] || G.flag}"/></svg>`;
const gav = (g, size = 48) => `<span class="gr-av" style="--s:${size}px">${av({ displayName: g.name, avatar: g.color }, size)}${gi('people', Math.round(size * 0.3), 3)}</span>`;
const fmtVal = (v, unit) => {
  if (v == null) return '–';
  const n = Number(v);
  return unit === 'km' || unit === 'km/h' || unit === 'h' ? (Math.round(n * 10) / 10).toLocaleString('en-US', { maximumFractionDigits: 1 }) : Math.round(n).toLocaleString('en-US');
};
const unitLbl = (u, v) => (u === 'rides' ? (Number(v) === 1 ? 'ride' : 'rides') : u === 'days' ? (Number(v) === 1 ? 'day' : 'days') : u);
const left = (c) => {
  const now = Date.now(), s = new Date(c.startsAt).getTime(), e = new Date(c.endsAt).getTime();
  if (c.status === 'cancelled') return 'Cancelled';
  if (c.status === 'closed' || e <= now) return `Ended ${ago(c.endsAt)}`;
  if (s > now) return `Starts in ${dur(s - now)}`;
  return `${dur(e - now)} left`;
};
const dur = (ms) => { const m = Math.round(ms / 60000); if (m < 60) return `${Math.max(1, m)} min`; const h = Math.round(m / 60); if (h < 48) return `${h} h`; const d = Math.floor(h / 24); return `${d} d${h % 24 ? ` ${h % 24} h` : ''}`; };
const hms = (s) => { if (s == null) return '–'; const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m} min`; };
const when = (t) => new Date(t).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
const goalText = (c) => (c.goal === 'reach_target' ? `${c.team ? 'Together: ' : 'First to '}${fmtVal(c.target, c.unit)} ${unitLbl(c.unit, c.target)}` : c.goal === 'most' ? 'Most by the deadline' : 'Best single ride');
const pct = (v, t) => (t ? Math.max(0, Math.min(100, (v / t) * 100)) : 0);
const ICON_FOR = { 'km-target': 'flag', 'km-most': 'road', 'days-target': 'calendar', 'climb-target': 'mountain', fastest: 'power', longest: 'trophy', explore: 'compass', 'early-bird': 'sun', 'team-km': 'people' };

// ---------- Activity home ----------
export function groupsHomeHTML() {
  if (!signedIn()) return '';
  if (!cache || Date.now() - cache.at > 60_000) refresh();
  const groups = cache?.groups || [], chals = (cache?.challenges || []).filter((c) => c.status === 'open');
  const mine = chals.filter((c) => c.me), invites = chals.filter((c) => !c.me);
  let h = '<h3 class="act-h">Groups &amp; challenges</h3><div class="kd-home gr-home">';
  if (mine.length || invites.length) {
    h += `<div class="gr-home-chals">${[...mine, ...invites].slice(0, 3).map((c) => chalMini(c)).join('')}</div>`;
  }
  if (groups.length) {
    h += `<div class="gr-home-groups">${groups.map((g) => `<button class="gr-home-g" data-act="gr-open" data-id="${g.id}">${gav(g, 44)}
      <span class="gr-home-g-txt"><b>${esc(g.name)}</b><small>${g.members} rider${g.members === 1 ? '' : 's'}${g.openChallenges ? ` · ${g.openChallenges} challenge${g.openChallenges > 1 ? 's' : ''}` : ''}</small></span>
      ${g.role === 'leader' ? `<span class="gr-crown">${gi('crown', 14, 2.6)}</span>` : ''}</button>`).join('')}</div>`;
  } else if (!mine.length) {
    h += `<div class="gr-home-empty"><b class="kd-h2" style="font-size:22px">Ride together</b><p>Make a group with friends: weekly leaderboard, shared goals and races like “first to 20 km”.</p></div>`;
  }
  h += `<div class="gr-home-btns"><button class="kd-btn lime sm" data-act="gr-new">${gi('plus', 18, 3.2)}CREATE GROUP</button>
    <button class="kd-btn ghost sm" data-act="gr-join">${gi('ticket', 18)}JOIN WITH CODE</button></div>`;
  if (chals.length || cache?.challenges?.length) h += `<button class="kd-link" data-act="gr-all">All challenges ›</button>`;
  return h + '</div>';
}
function chalMini(c) {
  const v = c.team ? c.teamValue : c.me?.value ?? 0;
  const bar = c.target ? `<span class="gr-bar"><i style="width:${pct(v, c.target)}%"></i></span>` : '';
  const right = !c.me ? '<span class="gr-pill hot">JOIN</span>' : c.me.finished ? `<span class="gr-pill gold">${gi('check', 14, 3.4)}${c.me.rank ? `#${c.me.rank}` : 'DONE'}</span>`
    : c.me.rank ? `<span class="gr-pill">#${c.me.rank}<small>/${c.entrants}</small></span>` : '';
  return `<button class="gr-mini" data-act="gr-chal" data-id="${c.id}"><span class="gr-mini-ico">${gi(ICON_FOR[c.preset], 20)}</span>
    <span class="gr-mini-txt"><b>${esc(c.title)}</b><small>${c.group ? esc(c.group.name) : 'Friends challenge'} · ${left(c)}</small>
    ${bar}${c.target ? `<small class="gr-mini-v">${fmtVal(v, c.unit)} / ${fmtVal(c.target, c.unit)} ${c.unit}</small>` : c.me ? `<small class="gr-mini-v">${fmtVal(v, c.unit)} ${unitLbl(c.unit, v)}</small>` : ''}</span>${right}</button>`;
}

// ---------- views ----------
export const handles = (kind) => ['gnew', 'gjoin', 'group', 'cnew', 'chal', 'challenges'].includes(kind);

export async function renderView(el, kind, arg, setTitle, setExtra) {
  if (kind === 'gnew') { setTitle('New group'); el.innerHTML = newGroupHTML(); return; }
  if (kind === 'gjoin') { setTitle('Join a group'); el.innerHTML = joinHTML(arg); setTimeout(() => el.querySelector('#gr-code')?.focus(), 300); return; }
  el.innerHTML = '<div class="soc-loading"><i></i></div>';
  try {
    if (kind === 'group') {
      setTitle(''); setExtra('share', 'gr-share'); el.dataset.gid = arg;
      if (detailCache.has(arg)) { el.innerHTML = groupHTML(detailCache.get(arg)); loadTab(arg); }
      if (detailCache.has(arg) && Date.now() - (detailAt.get(arg) || 0) < CACHE_MS) return;
      const d = await api('GET', `/v1/groups/${arg}`);
      detailAt.set(arg, Date.now());
      const fresh = !detailCache.has(arg) || JSON.stringify(detailCache.get(arg)) !== JSON.stringify(d);
      detailCache.set(arg, d);
      if (fresh && el.dataset.gid === arg) { el.innerHTML = groupHTML(d); loadTab(arg); }
      prefetch(arg);
    }
    else if (kind === 'cnew') { setTitle('New challenge'); el.innerHTML = await newChalHTML(arg); }
    else if (kind === 'chal') { const d = await api('GET', `/v1/challenges/${arg}`); setTitle(''); el.innerHTML = chalHTML(d); }
    else if (kind === 'challenges') { setTitle('Challenges'); el.innerHTML = await allChalsHTML(); }
  } catch (e) {
    el.innerHTML = `<div class="kd-err">${e.status === 404 ? 'Not found — it may have been removed, or you’re not a member.' : `Couldn’t reach RideMap online.<br><small>${esc(e.message)}</small>`}</div>`;
  }
}

function colorPicker(sel, name) {
  return Array.from({ length: 10 }, (_, i) => `<button class="${`c${i}` === sel ? 'on' : ''}" data-act="gr-color" data-c="c${i}" aria-label="Colour ${i + 1}">${av({ displayName: name || 'G', avatar: `c${i}` }, 42)}</button>`).join('');
}
function newGroupHTML() {
  return `<div class="kd-page soc-form gr-form">
    <div class="kd-card kd-glass" style="align-items:center"><div id="gr-prev">${gav({ name: 'G', color: 'c2' }, 84)}</div>
      <div class="kd-colors gr-colors">${colorPicker('c2', 'G')}</div></div>
    <label class="kd-form-lbl">Group name<span class="kd-field"><input id="gr-name" maxlength="40" placeholder="e.g. Tehransar Night Riders"></span></label>
    <label class="kd-form-lbl">About <small style="opacity:.6">(optional)</small><span class="kd-field"><input id="gr-desc" maxlength="140" placeholder="Where and when you ride"></span></label>
    <p class="kd-hint" style="margin:0 4px">You’ll be the leader. Invite friends with a code or link; members see each other’s ride totals, badges and challenge results — never routes.</p>
    <div class="kd-spacer"></div>
    <button class="kd-btn lime" data-act="gr-create">CREATE GROUP</button></div>`;
}
function joinHTML(code = '') {
  return `<div class="kd-page soc-form gr-form">
    <div class="kd-spacer"></div>
    <section class="kd-hero-card kd-glass">
      <div class="kd-hero-ico"><i class="kd-rays" style="--r:200px"></i><div class="kd-tile-ico" style="color:#1C4A00">${gi('ticket', 50, 1.8)}</div></div>
      <h2 class="kd-h2">Got an invite code?</h2>
      <p class="kd-p">Type the 6-letter code from your friend — or paste their invite link.</p>
      <span class="kd-field gr-code-field"><input id="gr-code" maxlength="60" value="${esc(code)}" placeholder="ABC123" autocapitalize="characters" autocomplete="off" spellcheck="false"></span>
    </section>
    <div class="kd-spacer"></div>
    <button class="kd-btn lime" data-act="gr-do-join">JOIN GROUP</button></div>`;
}

const CACHE_MS = 5 * 60_000;     // a seen tab stays cached 5 min (pull down to refresh sooner)
const detailCache = new Map();   // gid → /v1/groups/:id
const detailAt = new Map();
const tabCache = new Map();      // `${gid}|${tab}|${period}|${metric}` → html
const tabOf = (gid) => gtab[gid] || (detailCache.get(gid)?.openChallenges ? 'challenges' : 'board');
const tabKey = (gid, tab) => `${gid}|${tab}${tab === 'board' ? `|${lbState.period}|${lbState.metric}` : ''}`;
const SKELETON = `<div class="gr-skel">${'<i></i>'.repeat(4)}</div>`;

function groupHTML(d) {
  const g = d.group, tab = tabOf(g.id);
  const leader = d.myRole === 'leader';
  return `<div class="kd-page gr-page" data-gid="${g.id}">
    <section class="kd-card kd-glass gr-head">
      <div class="gr-head-row">${gav(g, 64)}<div class="gr-head-txt"><b>${esc(g.name)}</b><span>${d.members.length} rider${d.members.length === 1 ? '' : 's'}${leader ? ' · you lead' : ''}</span>
        ${g.description ? `<small>${esc(g.description)}</small>` : ''}</div></div>
      <div class="gr-invite"><span>Invite code</span><b>${esc(g.inviteCode)}</b>
        <button class="kd-btn cyan sm" data-act="gr-share">${gi('share', 16, 2.8)}INVITE</button></div>
    </section>
    <div class="kd-seg gr-tabs">${[['challenges', 'Challenges'], ['board', 'Ranking'], ['feed', 'Feed'], ['members', 'Members']]
      .map(([k, l]) => `<button class="${k === tab ? 'on' : ''}" data-act="gr-tab" data-tab="${k}">${l}</button>`).join('')}</div>
    <div id="gr-body">${tabCache.get(tabKey(g.id, tab)) || SKELETON}</div></div>`;
}

async function tabBody(gid, tab) {
  const d = detailCache.get(gid);
  if (tab === 'challenges') return groupChalsHTML(d.group, d);
  if (tab === 'board') return boardHTML(gid);
  if (tab === 'feed') return feedHTML(gid);
  return membersHTML(d);
}
// show the cached tab at once (or a skeleton), then refresh it in the background
let loadSeq = 0;
async function loadTab(gid, { force = false } = {}) {
  const tab = tabOf(gid), key = tabKey(gid, tab), seq = ++loadSeq;
  const body = () => document.querySelector(`.gr-page[data-gid="${gid}"] #gr-body`);
  const cached = tabCache.get(key);
  if (body()) body().innerHTML = cached || SKELETON;
  if (cached && !force && Date.now() - (tabCache.get(key + '@') || 0) < CACHE_MS) return;
  try {
    const html = await tabBody(gid, tab);
    tabCache.set(key, html); tabCache.set(key + '@', Date.now());
    if (seq === loadSeq && body() && html !== cached) body().innerHTML = html;
  } catch (e) { if (seq === loadSeq && body() && !cached) body().innerHTML = `<div class="kd-err">Couldn’t load — ${esc(e.message)}</div>`; }
}
// warm the other tabs so switching is instant
function prefetch(gid) {
  for (const tab of ['challenges', 'board', 'feed', 'members']) {
    const key = tabKey(gid, tab);
    if (tabCache.has(key) && Date.now() - (tabCache.get(key + '@') || 0) < CACHE_MS) continue;
    tabBody(gid, tab).then((html) => { tabCache.set(key, html); tabCache.set(key + '@', Date.now()); }).catch(() => {});
  }
}
function prefetchBoards(gid) { // other metrics of the same period, so chip taps are instant
  const save = lbState.metric;
  for (const [m] of METRICS) {
    if (m === save) continue;
    const key = `${gid}|board|${lbState.period}|${m}`;
    if (tabCache.has(key)) continue;
    const p = lbState.period;
    boardHTML(gid, p, m).then((html) => { tabCache.set(key, html); tabCache.set(key + '@', Date.now()); }).catch(() => {});
  }
}
const invalidate = (gid) => { for (const k of [...tabCache.keys()]) if (k.startsWith(gid + '|')) tabCache.delete(k); };

async function groupChalsHTML(g) {
  const { challenges } = await api('GET', `/v1/groups/${g.id}/challenges`);
  const open = challenges.filter((c) => c.status === 'open'), past = challenges.filter((c) => c.status !== 'open');
  return `<button class="kd-btn lime md gr-newc" data-act="gr-cnew" data-gid="${g.id}">${gi('plus', 20, 3.2)}NEW CHALLENGE</button>
    ${open.length ? `<h2 class="kd-label">Running · ${open.length}</h2><div class="kd-list">${open.map(chalCard).join('')}</div>`
    : '<div class="kd-empty"><p>No challenge running. Start one — a race to 20 km, the most km this week, or a shared team goal.</p></div>'}
    ${past.length ? `<h2 class="kd-label">Finished</h2><div class="kd-list">${past.slice(0, 10).map(chalCard).join('')}</div>` : ''}`;
}
function chalCard(c) {
  const v = c.team ? c.teamValue : c.me?.value ?? 0;
  const status = c.status !== 'open' ? (c.me?.rank ? `<span class="gr-pill ${c.me.rank === 1 ? 'gold' : ''}">${c.me.rank === 1 ? gi('crown', 13, 2.8) : ''}#${c.me.rank}</span>` : `<span class="gr-pill dim">${c.status === 'cancelled' ? 'CANCELLED' : 'ENDED'}</span>`)
    : !c.me ? '<span class="gr-pill hot">JOIN</span>' : c.me.finished ? `<span class="gr-pill gold">${gi('check', 13, 3.4)}DONE</span>` : c.me.rank ? `<span class="gr-pill">#${c.me.rank}<small>/${c.entrants}</small></span>` : '';
  return `<button class="kd-row kd-glass gr-ccard" data-act="gr-chal" data-id="${c.id}">
    <span class="kd-coin ${c.team ? 'purple' : c.goal === 'reach_target' ? 'k' : 'cyan'}" style="--c:44px">${gi(ICON_FOR[c.preset], 22, 2.6)}</span>
    <div class="kd-who"><span class="name">${esc(c.title)}</span><span class="sub">${goalText(c)} · ${left(c)} · ${c.entrants} in</span>
      ${c.target && (c.me || c.team) && c.status === 'open' ? `<span class="gr-bar"><i style="width:${pct(v, c.target)}%"></i></span>` : ''}</div>${status}</button>`;
}

const METRICS = [['km', 'km'], ['rides', 'Rides'], ['days', 'Days'], ['climb', 'Climb'], ['new', 'New streets'], ['time', 'Time']];
const MUNIT = { km: 'km', rides: 'rides', days: 'days', climb: 'm', new: 'km', time: 'h' };
async function boardHTML(gid, period = lbState.period, metric = lbState.metric) {
  const lb = await api('GET', `/v1/groups/${gid}/leaderboard?period=${period}&metric=${metric}`);
  const rows = lb.rows, u = MUNIT[lb.metric];
  const top = rows.filter((r) => r.value > 0).slice(0, 3);
  const podium = top.length ? `<div class="gr-podium">${[1, 0, 2].map((i) => top[i] ? `<div class="gr-pod p${i + 1}">${av(top[i].user, i === 0 ? 70 : 56)}
      ${i === 0 ? `<span class="gr-pod-crown">${gi('crown', 22, 2.4)}</span>` : ''}<b>${esc(top[i].user.displayName)}</b><span>${fmtVal(top[i].value, u)} ${unitLbl(u, top[i].value)}</span>
      <div class="gr-pod-step">${top[i].rank}</div></div>` : '<div class="gr-pod empty"></div>').join('')}</div>` : '';
  return `<div class="kd-seg gr-period">${[['week', 'This week'], ['month', 'This month'], ['all', 'All time']].map(([k, l]) => `<button class="${k === lb.period ? 'on' : ''}" data-act="gr-period" data-v="${k}">${l}</button>`).join('')}</div>
    <div class="gr-chips">${METRICS.map(([k, l]) => `<button class="${k === lb.metric ? 'on' : ''}" data-act="gr-metric" data-v="${k}">${l}</button>`).join('')}</div>
    ${podium || '<div class="kd-empty"><p>No rides yet in this period. The first ride takes the crown 👑</p></div>'}
    <div class="kd-list">${rows.map((r) => `<div class="kd-row kd-glass gr-lb ${r.me ? 'me' : ''}" data-user="${esc(r.user.handle)}"><span class="gr-rank">${r.value > 0 ? r.rank : '–'}</span>${av(r.user, 40)}
      <div class="kd-who"><span class="name">${esc(r.user.displayName)}${r.me ? ' <small>(you)</small>' : ''}</span><span class="sub">${r.rides} ride${r.rides === 1 ? '' : 's'}</span></div>
      <b class="gr-lb-v">${fmtVal(r.value, u)}<small> ${unitLbl(u, r.value)}</small></b></div>`).join('')}</div>`;
}

async function feedHTML(gid) {
  const { items } = await api('GET', `/v1/groups/${gid}/feed`);
  const line = (i) => {
    const n = `<b>${esc(i.user?.displayName || 'Someone')}</b>`, c = i.challenge ? `<b class="gold">${esc(i.challenge.title)}</b>` : '';
    switch (i.kind) {
      case 'created': return [gi('flag', 18), `${n} created the group`];
      case 'joined': return [gi('people', 18), `${n} joined`];
      case 'left': return [gi('door', 18), `${n} left`];
      case 'removed': return [gi('door', 18), `${n} was removed`];
      case 'leader': return [gi('crown', 18), `${n} is the new leader`];
      case 'ride': return [gi('bike', 18), `${n} rode <b class="lime">${i.km} km</b>`];
      case 'badge': return [gi('trophy', 18), `${n} earned ${i.trophyIds?.length > 1 ? `${i.trophyIds.length} awards` : 'a new award'} 🏅`];
      case 'challenge_new': return [gi('swords', 18), `${n} started ${c}`];
      case 'challenge_finish': return [gi('check', 18), `${n} finished ${c}${i.rank ? ` — #${i.rank}` : ''} 🏁`];
      case 'challenge_team_done': return [gi('people', 18), `Team goal reached: ${c} 🎉`];
      case 'challenge_closed': return [gi('crown', 18), `${c} ended${i.top?.[0] ? ` — winner <b>${esc(i.top[0].user.displayName)}</b> 🏆` : ''}`];
      default: return null;
    }
  };
  const rows = items.map((i) => { const l = line(i); return l && `<div class="gr-feed-i ${i.kind}" ${i.challenge ? `data-act="gr-chal" data-id="${i.challenge.id}"` : ''}>
    ${i.user ? av(i.user, 36) : `<span class="gr-feed-ico">${l[0]}</span>`}<div><p>${l[1]}</p><small>${ago(i.at)}</small></div><span class="gr-feed-k">${l[0]}</span></div>`; }).filter(Boolean);
  return rows.length ? `<div class="gr-feed kd-glass">${rows.join('')}</div>` : '<div class="kd-empty"><p>Nothing yet. Rides, badges and challenges of members show up here.</p></div>';
}

function membersHTML(d) {
  const me = account()?.userId, leader = d.myRole === 'leader';
  return `<div class="kd-list">${d.members.map((m) => `<div class="kd-row kd-glass" data-user="${esc(m.handle)}">${av(m, 44)}
    <div class="kd-who"><span class="name">${esc(m.displayName)}${m.role === 'leader' ? ` <span class="gr-crown inline">${gi('crown', 13, 2.6)}</span>` : ''}${m.id === me ? ' <small>(you)</small>' : ''}</span>
      <span class="sub">${m.kmWeek ? `${m.kmWeek} km this week` : 'No rides this week'}${m.streak >= 2 ? ` · ${m.streak}-day streak` : ''}</span></div>
    ${leader && m.id !== me ? `<span class="gr-mem-acts"><button class="gr-mini-btn" data-act="gr-lead" data-uid="${m.id}" data-name="${esc(m.displayName)}" aria-label="Make leader">${gi('crown', 16)}</button>
      <button class="gr-mini-btn danger" data-act="gr-kick" data-uid="${m.id}" data-name="${esc(m.displayName)}" aria-label="Remove">${gi('x', 16, 3)}</button></span>` : ''}</div>`).join('')}</div>
    ${leader ? `<button class="kd-row kd-glass" data-act="gr-rename"><span class="kd-coin cyan" style="--c:40px">${gi('flag', 20)}</span><div class="kd-who"><span class="name">Rename group</span><span class="sub">Name and description</span></div></button>
      <button class="kd-row kd-glass" data-act="gr-reset"><span class="kd-coin gold" style="--c:40px">${gi('refresh', 20)}</span><div class="kd-who"><span class="name">New invite code</span><span class="sub">The old code and link stop working</span></div></button>` : ''}
    <button class="kd-link danger" data-act="gr-leave">${leader && d.members.length === 1 ? 'Delete this group' : 'Leave this group'}</button>`;
}

// ---------- create a challenge ----------
async function newChalHTML(target) {
  presets = presets || (await api('GET', '/v1/challenge-presets')).presets;
  const friendsMode = target === 'friends';
  let friends = [];
  if (friendsMode) friends = (await api('GET', '/v1/me/following')).users.filter((u) => u.followsMe);
  if (!draft || draft.target !== target) draft = { target, preset: 'km-target', days: 7, value: null, minKm: null, invite: new Set() };
  const list = presets.filter((p) => !(friendsMode && p.team));
  const p = list.find((x) => x.id === draft.preset) || list[0];
  draft.preset = p.id;
  const val = draft.value ?? p.target, minKm = draft.minKm ?? p.minKm;
  const editor = p.edit === 'minkm'
    ? `<label class="kd-form-lbl">Minimum ride<span class="kd-field"><input id="gr-minkm" type="number" inputmode="decimal" min="1" max="500" value="${minKm}"><span class="post">km</span></span></label>`
    : p.edit ? `<label class="kd-form-lbl">Goal<span class="kd-field"><input id="gr-target" type="number" inputmode="decimal" min="1" value="${val}"><span class="post">${p.unit}</span></span></label>` : '';
  return `<div class="kd-page soc-form gr-form">
    <h2 class="kd-label">Pick a challenge</h2>
    <div class="gr-presets">${list.map((x) => `<button class="gr-preset ${x.id === p.id ? 'on' : ''}" data-act="gr-preset" data-id="${x.id}">
      <span class="kd-coin ${x.team ? 'purple' : x.goal === 'reach_target' ? 'k' : 'cyan'}" style="--c:38px">${gi(ICON_FOR[x.id], 19, 2.6)}</span><b>${esc(x.name)}</b><small>${esc(x.blurb)}</small></button>`).join('')}</div>
    ${editor}
    <h2 class="kd-label">How long</h2>
    <div class="gr-chips big">${[[1, '1 day'], [3, '3 days'], [7, '1 week'], [14, '2 weeks'], [30, '1 month']].map(([d, l]) => `<button class="${d === draft.days ? 'on' : ''}" data-act="gr-days" data-v="${d}">${l}</button>`).join('')}</div>
    <label class="kd-form-lbl">Name <small style="opacity:.6">(optional)</small><span class="kd-field"><input id="gr-title" maxlength="60" placeholder="e.g. December 20 km race"></span></label>
    ${friendsMode ? `<h2 class="kd-label">Challenge friends</h2>${friends.length ? `<div class="kd-list">${friends.map((u) => `<label class="kd-row kd-glass gr-pick">${av(u, 40)}
      <div class="kd-who"><span class="name">${esc(u.displayName)}</span><span class="sub">@${esc(u.handle)}</span></div><input type="checkbox" data-pick="${u.id}" ${draft.invite.has(u.id) ? 'checked' : ''}><span class="gr-check">${gi('check', 16, 3.4)}</span></label>`).join('')}</div>`
      : '<div class="kd-empty"><p>Friends are people you follow who follow you back. Add some first.</p></div>'}` : ''}
    <p class="kd-hint" style="margin:0 4px">Rides count from the start. Rides above 45 km/h average are ignored.</p>
    <div class="kd-spacer"></div>
    <button class="kd-btn lime" data-act="gr-cdo" data-target="${esc(target)}">START CHALLENGE</button></div>`;
}

// ---------- a challenge ----------
function chalHTML(d) {
  const c = d.challenge, me = d.entries.find((e) => e.me), closed = c.status !== 'open';
  const u = c.unit;
  let hero = '';
  if (c.team) {
    hero = `<div class="gr-team"><div class="gr-big"><b>${fmtVal(c.teamValue, u)}</b><span>/ ${fmtVal(c.target, u)} ${u} together</span></div>
      <span class="gr-bar big"><i style="width:${pct(c.teamValue, c.target)}%"></i></span>${c.teamFinishedAt ? `<p class="gr-done">${gi('check', 16, 3.4)} Goal reached ${when(c.teamFinishedAt)} 🎉</p>` : ''}</div>`;
  } else if (me) {
    hero = `<div class="gr-big"><b>${fmtVal(me.value, u)}</b><span>${c.target ? `/ ${fmtVal(c.target, u)} ` : ''}${unitLbl(u, c.target || me.value)}</span>${me.rank ? `<em>#${me.rank} of ${d.entries.length}</em>` : ''}</div>
      ${c.target ? `<span class="gr-bar big"><i style="width:${pct(me.value, c.target)}%"></i></span>` : ''}${me.finishedAt ? `<p class="gr-done">${gi('check', 16, 3.4)} Finished ${when(me.finishedAt)}</p>` : ''}`;
  }
  const podium = closed && !c.team ? (() => {
    const top = d.entries.filter((e) => e.rank && e.rank <= 3);
    return top.length ? `<div class="gr-podium">${[1, 0, 2].map((i) => top[i] ? `<div class="gr-pod p${i + 1}">${av(top[i].user, i === 0 ? 70 : 56)}
      ${i === 0 ? `<span class="gr-pod-crown">${gi('crown', 22, 2.4)}</span>` : ''}<b>${esc(top[i].user.displayName)}</b><span>${fmtVal(top[i].value, u)} ${unitLbl(u, top[i].value)}</span><div class="gr-pod-step">${top[i].rank}</div></div>` : '<div class="gr-pod empty"></div>').join('')}</div>` : '';
  })() : '';
  const rows = d.entries.map((e) => {
    const done = !!e.finishedAt;
    const detail = closed || done
      ? `<div class="gr-res"><span>${done ? `${gi('check', 13, 3.4)} ${when(e.finishedAt)}` : `${gi('x', 12, 3.4)} not finished`}</span>${e.timeToFinishS != null ? `<span>${gi('clock', 13)} ${hms(e.timeToFinishS)} to finish</span>` : ''}
        <span>${gi('bike', 13)} ${hms(e.ridingS)} riding</span>${e.avgKmh ? `<span>${gi('power', 13)} ${e.avgKmh} km/h</span>` : ''}</div>` : '';
    return `<div class="kd-row kd-glass gr-entry ${e.me ? 'me' : ''} ${done ? 'done' : ''}" data-user="${esc(e.user.handle)}"><span class="gr-rank">${e.rank ?? '–'}</span>${av(e.user, 40)}
      <div class="kd-who"><span class="name">${esc(e.user.displayName)}${e.me ? ' <small>(you)</small>' : ''}</span>
        ${c.target && !c.team ? `<span class="gr-bar"><i style="width:${pct(e.value, c.target)}%"></i></span>` : ''}${detail}</div>
      <b class="gr-lb-v">${fmtVal(e.value, u)}<small> ${unitLbl(u, e.value)}</small></b></div>`;
  }).join('');
  const pending = d.invited.filter((x) => !x.joined);
  return `<div class="kd-page gr-page">
    <section class="kd-card kd-glass gr-chero">
      <div class="gr-chero-top"><span class="kd-coin ${c.team ? 'purple' : c.goal === 'reach_target' ? 'k' : 'cyan'}" style="--c:52px">${gi(ICON_FOR[c.preset], 26, 2.6)}</span>
        <div><b class="kd-h2" style="font-size:24px">${esc(c.title)}</b><span>${c.group ? esc(c.group.name) : 'Friends challenge'}${c.createdBy ? ` · by ${esc(c.createdBy.displayName)}` : ''}</span></div></div>
      <div class="gr-chips static"><span>${gi('flag', 14)} ${goalText(c)}</span>${c.minKm ? `<span>${gi('bike', 14)} rides ≥ ${c.minKm} km</span>` : ''}<span class="${closed ? '' : 'hot'}">${gi('clock', 14)} ${left(c)}</span></div>
      ${hero}
      ${d.canJoin ? `<button class="kd-btn lime md" data-act="gr-cjoin" data-id="${c.id}" style="width:100%">${gi('plus', 20, 3.2)}JOIN CHALLENGE</button>` : ''}
    </section>
    ${podium}
    <h2 class="kd-label">${closed ? 'Results' : 'Live board'} · ${d.entries.length}</h2>
    <div class="kd-list">${rows || '<div class="kd-empty"><p>Nobody has joined yet.</p></div>'}</div>
    ${pending.length ? `<p class="kd-hint" style="margin:4px">Waiting for ${pending.map((x) => esc(x.displayName)).join(', ')} to join.</p>` : ''}
    ${d.joined && !closed ? `<button class="kd-link danger" data-act="gr-cleave" data-id="${c.id}">Leave this challenge</button>` : ''}
    ${d.canCancel ? `<button class="kd-link danger" data-act="gr-ccancel" data-id="${c.id}">Cancel challenge for everyone</button>` : ''}</div>`;
}

async function allChalsHTML() {
  const [open, closed] = await Promise.all([api('GET', '/v1/challenges'), api('GET', '/v1/challenges?status=closed')]);
  return `<div class="kd-page"><button class="kd-btn cyan md" data-act="gr-cnew" data-gid="friends">${gi('swords', 20)}CHALLENGE FRIENDS</button>
    <h2 class="kd-label">Running · ${open.challenges.length}</h2>
    <div class="kd-list">${open.challenges.map(chalCard).join('') || '<div class="kd-empty"><p>No running challenges. Start one in a group, or challenge friends directly.</p></div>'}</div>
    ${closed.challenges.length ? `<h2 class="kd-label">Finished</h2><div class="kd-list">${closed.challenges.map(chalCard).join('')}</div>` : ''}</div>`;
}

// ---------- clicks ----------
const view = () => document.getElementById('ride-list');
async function rerenderGroup(gid) {
  const d = await api('GET', `/v1/groups/${gid}`);
  detailAt.set(gid, Date.now());
  detailCache.set(gid, d); invalidate(gid);
  view().innerHTML = groupHTML(d);
  await loadTab(gid, { force: true });
  prefetch(gid);
}
export async function onClick(t) {
  const act = t.dataset.act;
  const run = async (fn) => { t.classList.add('busy'); try { await fn(); } catch (e) { host.toast(e.message ? `Couldn’t do that — ${e.message}` : 'Couldn’t do that'); } finally { t.classList.remove('busy'); } };
  const gid = t.closest('.gr-page')?.dataset.gid;
  switch (act) {
    case 'gr-new': host.openView('social:gnew'); break;
    case 'gr-join': host.openView('social:gjoin'); break;
    case 'gr-all': host.openView('social:challenges'); break;
    case 'gr-open': host.openView(`social:group:${t.dataset.id}`); break;
    case 'gr-chal': host.openView(`social:chal:${t.dataset.id}`); break;
    case 'gr-cnew': draft = null; host.openView(`social:cnew:${t.dataset.gid}`); break;
    case 'gr-color': {
      const root = t.closest('.gr-form');
      root.querySelectorAll('.gr-colors button').forEach((b) => b.classList.toggle('on', b === t));
      root.querySelector('#gr-prev').innerHTML = gav({ name: root.querySelector('#gr-name').value || 'G', color: t.dataset.c }, 84);
      break;
    }
    case 'gr-create': await run(async () => {
      const root = t.closest('.gr-form');
      const name = root.querySelector('#gr-name').value.trim();
      if (!name) return host.toast('Give your group a name.');
      const d = await api('POST', '/v1/groups', { name, description: root.querySelector('#gr-desc').value, color: root.querySelector('.gr-colors .on')?.dataset.c || 'c2' });
      refresh();
      gtab[d.group.id] = 'members';
      host.openView(`social:group:${d.group.id}`, { replace: true });
      host.toast('Group created — now invite your friends 🎉');
    }); break;
    case 'gr-do-join': await run(async () => {
      const raw = t.closest('.gr-form').querySelector('#gr-code').value;
      const code = (/\/j\/([A-Za-z0-9]+)/.exec(raw)?.[1] || raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (code.length < 4) return host.toast('Type the invite code.');
      try {
        const d = await api('POST', '/v1/groups/join', { code });
        refresh();
        host.openView(`social:group:${d.group.id}`, { replace: true });
        host.toast(d.already ? 'You’re already in this group.' : `Welcome to ${d.group.name}! 🚴`);
      } catch (e) { if (e.status === 404) return host.toast('No group with that code — check it or ask for a new one.'); throw e; }
    }); break;
    case 'gr-share': {
      const page = document.querySelector('.gr-page[data-gid]');
      const code = page?.querySelector('.gr-invite b')?.textContent, name = page?.querySelector('.gr-head-txt b')?.textContent;
      if (!code) break;
      const link = `${host.shareBase}/j/${code}`;
      const text = `Join my RideMap group “${name}” 🚴 Code: ${code}\n${link}`;
      await run(async () => {
        if (host.native) await host.native.share.share({ title: 'RideMap group', text, url: link });
        else if (navigator.share) await navigator.share({ title: 'RideMap group', text, url: link }).catch(() => {});
        else { await navigator.clipboard?.writeText(text); host.toast('Invite copied.'); }
      });
      break;
    }
    case 'gr-tab': if (gid) {
      gtab[gid] = t.dataset.tab;
      t.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === t));
      loadTab(gid);
    } break;
    case 'gr-period': case 'gr-metric': if (gid) {
      if (act === 'gr-period') lbState.period = t.dataset.v; else lbState.metric = t.dataset.v;
      t.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === t));
      loadTab(gid);
      prefetchBoards(gid);
    } break;
    case 'gr-lead': if (confirm(`Make ${t.dataset.name} the group leader? You become a member.`)) await run(async () => { await api('POST', `/v1/groups/${gid}/leader`, { userId: t.dataset.uid }); await rerenderGroup(gid); refresh(); }); break;
    case 'gr-kick': if (confirm(`Remove ${t.dataset.name} from the group?`)) await run(async () => { await api('DELETE', `/v1/groups/${gid}/members/${t.dataset.uid}`); await rerenderGroup(gid); }); break;
    case 'gr-rename': {
      const cur = document.querySelector('.gr-head-txt b')?.textContent || '';
      const name = prompt('Group name', cur);
      if (name == null) break;
      const desc = prompt('About the group (optional)', document.querySelector('.gr-head-txt small')?.textContent || '');
      await run(async () => { await api('PATCH', `/v1/groups/${gid}`, { name: name.trim() || cur, ...(desc != null ? { description: desc } : {}) }); await rerenderGroup(gid); refresh(); });
      break;
    }
    case 'gr-reset': if (confirm('Make a new invite code? The old code and links stop working.')) await run(async () => { await api('POST', `/v1/groups/${gid}/invite/reset`); await rerenderGroup(gid); }); break;
    case 'gr-leave': if (confirm('Leave this group?')) await run(async () => { await api('DELETE', `/v1/groups/${gid}/members/${account().userId}`); await refresh(); host.back(); host.toast('You left the group.'); }); break;
    case 'gr-preset': draft.preset = t.dataset.id; draft.value = null; draft.minKm = null; await run(async () => { view().innerHTML = await newChalHTML(draft.target); }); break;
    case 'gr-days': draft.days = Number(t.dataset.v); t.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === t)); break;
    case 'gr-cdo': await run(async () => {
      const root = t.closest('.gr-form');
      const body = { preset: draft.preset, days: draft.days, title: root.querySelector('#gr-title').value };
      const tv = root.querySelector('#gr-target')?.value, mk = root.querySelector('#gr-minkm')?.value;
      if (tv != null) body.target = Number(tv);
      if (mk != null) body.minKm = Number(mk);
      let d;
      if (draft.target === 'friends') {
        const ids = [...root.querySelectorAll('[data-pick]:checked')].map((x) => x.dataset.pick);
        if (!ids.length) return host.toast('Pick at least one friend.');
        d = await api('POST', '/v1/challenges', { ...body, inviteUserIds: ids });
      } else d = await api('POST', `/v1/groups/${draft.target}/challenges`, body);
      draft = null;
      tabCache.clear();
      refresh();
      host.openView(`social:chal:${d.challenge.id}`, { replace: true });
      host.toast('Challenge on! Everyone has been told 📣');
    }); break;
    case 'gr-cjoin': await run(async () => { const d = await api('POST', `/v1/challenges/${t.dataset.id}/join`); view().innerHTML = chalHTML(d); tabCache.clear(); refresh(); host.toast('You’re in! Your rides count from the start 🚴'); }); break;
    case 'gr-cleave': if (confirm('Leave this challenge? Your progress is removed.')) await run(async () => { await api('DELETE', `/v1/challenges/${t.dataset.id}/join`); refresh(); host.back(); }); break;
    case 'gr-ccancel': if (confirm('Cancel this challenge for everyone?')) await run(async () => { await api('DELETE', `/v1/challenges/${t.dataset.id}`); refresh(); host.back(); host.toast('Challenge cancelled.'); }); break;
    default: return false;
  }
  return true;
}
export function onInput(e) {
  if (!draft) return;
  if (e.target.id === 'gr-target') draft.value = e.target.value;
  if (e.target.id === 'gr-minkm') draft.minKm = e.target.value;
  if (e.target.dataset.pick) { if (e.target.checked) draft.invite.add(e.target.dataset.pick); else draft.invite.delete(e.target.dataset.pick); }
  if (e.target.id === 'gr-name') {
    const root = e.target.closest('.gr-form'), sel = root.querySelector('.gr-colors .on')?.dataset.c || 'c2', name = e.target.value || 'G';
    root.querySelector('.gr-colors').innerHTML = colorPicker(sel, name);
    root.querySelector('#gr-prev').innerHTML = gav({ name, color: sel }, 84);
  }
}

// ---------- notifications ----------
export function inboxLine(i) {
  const n = i.from?.displayName || 'Someone', t = i.challenge?.title;
  switch (i.kind) {
    case 'group_join': return [`${n} joined ${i.group?.name || 'your group'} 🚴`, 'Say hi with a challenge'];
    case 'group_leader': return [`You’re now the leader of ${i.group?.name} 👑`, ''];
    case 'challenge_new': return [`${n} started “${t}” in ${i.group?.name || 'your group'}`, 'Tap Join — your rides count automatically'];
    case 'challenge_invite': return [`⚔️ ${n} challenged you: “${t}”`, 'Open RideMap to accept'];
    case 'challenge_joined': return [`${n} joined “${t}”`, 'Game on!'];
    case 'challenge_half': return [`Halfway there in “${t}” 💪`, 'Keep riding'];
    case 'challenge_finish': return [`🏁 ${n} finished “${t}”${i.rank ? ` — #${i.rank}` : ''}`, 'Can you catch up?'];
    case 'challenge_team_done': return [`🎉 Team goal reached: “${t}”`, 'Great riding, everyone'];
    case 'challenge_soon': return [`⏰ 24 h left in “${t}”`, 'One more ride?'];
    case 'challenge_result': return [i.rank === 1 ? `🏆 You won “${t}”!` : `“${t}” ended — you’re #${i.rank ?? '–'} of ${i.of}`, i.winner && i.rank !== 1 ? `Winner: ${i.winner.displayName}` : 'See the results'];
    default: return null;
  }
}
export const isGroupKind = (k) => /^(group_|challenge_)/.test(k);

// "+8.2 km in Ride 20 km — 14.5 / 20" after a ride uploads
export function onChallengeProgress(list) {
  if (!list?.length) return;
  refresh();
  const done = list.find((c) => c.justFinished);
  if (done) { host.toast(`🏁 You finished “${done.title}”${done.rank ? ` — #${done.rank} of ${done.of}` : ''}!`, 7000); host.celebrate?.(); return; }
  const c = list[0];
  const g = c.gained > 0 ? `+${fmtVal(c.gained, c.unit)} ${unitLbl(c.unit, c.gained)} in` : 'Updated';
  host.toast(`${g} “${c.title}” · ${fmtVal(c.value, c.unit)}${c.target ? ` / ${fmtVal(c.target, c.unit)}` : ''} ${c.unit}${list.length > 1 ? ` (+${list.length - 1} more)` : ''}`, 6000);
}

// deep links: ridemap://join/CODE, https://…/j/CODE, ?j=CODE
export function openJoin(code) {
  if (!signedIn()) { host.toast('Create your profile first, then join the group.'); host.openSheet('social:setup'); return; }
  host.openSheet(`social:gjoin:${String(code).toUpperCase().replace(/[^A-Z0-9]/g, '')}`);
}

// pull-to-refresh: drop every cached group/challenge view so the next render fetches fresh data
export function clearCache() { tabCache.clear(); detailCache.clear(); detailAt.clear(); return refresh(); }
