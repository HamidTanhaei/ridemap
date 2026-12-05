// Groups (create / join by code / leave / leader actions), group feed, leaderboards and challenges.
import { randomBytes } from 'node:crypto';
import { PRESETS, PRESET_BY_ID, ruleFromPreset, evaluate, evaluateTeam, rank, periodStart, UNITS, display } from './challenges.js';

const MAX_MEMBERS = 50, MAX_GROUPS = 10, MAX_INVITES = 20;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(randomBytes(6), (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
const COLORS = /^c\d$/;
const UUID = /^[0-9a-f-]{36}$/;

export function registerGroups(app, { q, one, auth, ts, now, HttpError, publicUser, peopleStats }) {
  const bad = (code, msg) => new HttpError(400, code, msg);
  const notFound = () => new HttpError(404, 'not_found');
  const forbid = (msg) => new HttpError(403, 'forbidden', msg);
  const idParam = (v) => { if (!UUID.test(String(v))) throw notFound(); return String(v); };
  const ms = (d) => (d ? new Date(d).getTime() : null);

  const member = (gid, uid) => one('select * from group_members where group_id=$1 and user_id=$2', [gid, uid]);
  const requireMember = async (gid, uid) => { const m = await member(gid, uid); if (!m) throw notFound(); return m; };
  const requireLeader = async (gid, uid) => { const m = await requireMember(gid, uid); if (m.role !== 'leader') throw forbid('Only the group leader can do that'); return m; };
  const event = (gid, uid, kind, payload = {}) => q('insert into group_events (group_id, user_id, kind, payload, created_at) values ($1,$2,$3,$4,$5)', [gid, uid, kind, JSON.stringify(payload), ts()]);
  const inbox = (uid, kind, payload) => q('insert into inbox (user_id, kind, payload, created_at) values ($1,$2,$3,$4)', [uid, kind, JSON.stringify(payload), ts()]);
  const userRow = (uid) => one('select * from users where id=$1', [uid]);
  const groupPublic = (g) => ({ id: g.id, name: g.name, color: g.color, description: g.description });

  // ---------- groups ----------
  async function groupDetail(gid, uid) {
    const g = await one('select * from groups where id=$1', [gid]);
    if (!g) throw notFound();
    const rows = await q(`select u.*, m.role, m.joined_at from group_members m join users u on u.id=m.user_id where m.group_id=$1 order by m.joined_at`, [gid]);
    const stats = await peopleStats(rows.map((r) => r.id));
    const mine = rows.find((r) => r.id === uid);
    const open = await one(`select count(*)::int n from challenges where group_id=$1 and status='open' and ends_at > $2`, [gid, ts()]);
    return {
      group: { ...groupPublic(g), inviteCode: g.invite_code, leaderId: g.leader_id, createdAt: g.created_at },
      myRole: mine?.role || null, openChallenges: open.n,
      members: rows.map((r) => ({ ...publicUser(r), role: r.role, joinedAt: r.joined_at, ...stats.get(r.id) })),
    };
  }

  app.post('/v1/groups', { onRequest: auth, schema: { body: { type: 'object', required: ['name'], properties: {
    name: { type: 'string', minLength: 1, maxLength: 40 }, color: { type: 'string' }, description: { type: 'string', maxLength: 140 } } } } }, async (req) => {
    const n = await one('select count(*)::int n from group_members where user_id=$1', [req.uid]);
    if (n.n >= MAX_GROUPS) throw bad('too_many_groups', `You can be in up to ${MAX_GROUPS} groups`);
    const name = req.body.name.trim();
    if (!name) throw bad('name');
    const g = await one(`insert into groups (name, invite_code, leader_id, color, description, created_at) values ($1,$2,$3,$4,$5,$6) returning *`,
      [name, newCode(), req.uid, COLORS.test(req.body.color || '') ? req.body.color : 'c2', (req.body.description || '').trim(), ts()]);
    await q(`insert into group_members (group_id, user_id, role, joined_at) values ($1,$2,'leader',$3)`, [g.id, req.uid, ts()]);
    await event(g.id, req.uid, 'created', { name });
    return groupDetail(g.id, req.uid);
  });

  app.post('/v1/groups/join', { onRequest: auth, schema: { body: { type: 'object', required: ['code'], properties: { code: { type: 'string', maxLength: 20 } } } } }, async (req) => {
    const code = req.body.code.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const g = await one('select * from groups where invite_code=$1', [code]);
    if (!g) throw new HttpError(404, 'bad_code', 'No group with that code');
    if (await member(g.id, req.uid)) return { ...(await groupDetail(g.id, req.uid)), already: true };
    const [cnt, mine] = await Promise.all([one('select count(*)::int n from group_members where group_id=$1', [g.id]), one('select count(*)::int n from group_members where user_id=$1', [req.uid])]);
    if (cnt.n >= MAX_MEMBERS) throw bad('group_full', `This group is full (${MAX_MEMBERS} riders)`);
    if (mine.n >= MAX_GROUPS) throw bad('too_many_groups', `You can be in up to ${MAX_GROUPS} groups`);
    await q(`insert into group_members (group_id, user_id, role, joined_at) values ($1,$2,'member',$3)`, [g.id, req.uid, ts()]);
    await event(g.id, req.uid, 'joined');
    const me = await userRow(req.uid);
    await inbox(g.leader_id, 'group_join', { group: groupPublic(g), from: publicUser(me) });
    return groupDetail(g.id, req.uid);
  });

  app.get('/v1/groups', { onRequest: auth }, async (req) => {
    const rows = await q(`select g.*, m.role,
        (select count(*)::int from group_members x where x.group_id=g.id) members,
        (select count(*)::int from challenges c where c.group_id=g.id and c.status='open' and c.ends_at > $2) open_challenges,
        (select max(e.id) from group_events e where e.group_id=g.id) last_event
      from group_members m join groups g on g.id=m.group_id where m.user_id=$1 order by g.name`, [req.uid, ts()]);
    // avatars of the first members, for the list cards
    const ids = rows.map((r) => r.id);
    const faces = ids.length ? await q(`select m.group_id, u.* from group_members m join users u on u.id=m.user_id where m.group_id = any($1::uuid[]) order by m.joined_at`, [ids]) : [];
    return { groups: rows.map((g) => ({ ...groupPublic(g), role: g.role, members: g.members, openChallenges: g.open_challenges, lastEvent: Number(g.last_event || 0),
      faces: faces.filter((f) => f.group_id === g.id).slice(0, 4).map(publicUser) })) };
  });

  app.get('/v1/groups/:id', { onRequest: auth }, async (req) => {
    const gid = idParam(req.params.id);
    await requireMember(gid, req.uid);
    return groupDetail(gid, req.uid);
  });

  app.patch('/v1/groups/:id', { onRequest: auth, schema: { body: { type: 'object', properties: {
    name: { type: 'string', minLength: 1, maxLength: 40 }, color: { type: 'string' }, description: { type: 'string', maxLength: 140 } } } } }, async (req) => {
    const gid = idParam(req.params.id);
    await requireLeader(gid, req.uid);
    const b = req.body || {};
    if (b.name != null) await q('update groups set name=$2 where id=$1', [gid, b.name.trim() || 'Group']);
    if (b.color != null && COLORS.test(b.color)) await q('update groups set color=$2 where id=$1', [gid, b.color]);
    if (b.description != null) await q('update groups set description=$2 where id=$1', [gid, b.description.trim()]);
    return groupDetail(gid, req.uid);
  });

  app.post('/v1/groups/:id/invite/reset', { onRequest: auth }, async (req) => {
    const gid = idParam(req.params.id);
    await requireLeader(gid, req.uid);
    const g = await one('update groups set invite_code=$2 where id=$1 returning invite_code', [gid, newCode()]);
    return { inviteCode: g.invite_code };
  });

  app.post('/v1/groups/:id/leader', { onRequest: auth, schema: { body: { type: 'object', required: ['userId'], properties: { userId: { type: 'string' } } } } }, async (req) => {
    const gid = idParam(req.params.id), to = idParam(req.body.userId);
    await requireLeader(gid, req.uid);
    if (!(await member(gid, to))) throw notFound();
    await passLeadership(gid, req.uid, to);
    return groupDetail(gid, req.uid);
  });
  async function passLeadership(gid, from, to) {
    await q(`update group_members set role='member' where group_id=$1 and user_id=$2`, [gid, from]);
    await q(`update group_members set role='leader' where group_id=$1 and user_id=$2`, [gid, to]);
    await q('update groups set leader_id=$2 where id=$1', [gid, to]);
    await event(gid, to, 'leader');
    const g = await one('select * from groups where id=$1', [gid]);
    await inbox(to, 'group_leader', { group: groupPublic(g) });
  }

  // leave (self) or remove (leader). A leader who leaves hands over to the longest-standing member.
  app.delete('/v1/groups/:id/members/:userId', { onRequest: auth }, async (req) => {
    const gid = idParam(req.params.id), uid = idParam(req.params.userId);
    const actor = await requireMember(gid, req.uid);
    if (uid !== req.uid && actor.role !== 'leader') throw forbid('Only the leader can remove members');
    const target = await member(gid, uid);
    if (!target) throw notFound();
    if (target.role === 'leader') {
      const next = await one(`select user_id from group_members where group_id=$1 and user_id<>$2 order by joined_at limit 1`, [gid, uid]);
      if (!next) { await q('delete from groups where id=$1', [gid]); return { deleted: true }; }
      await passLeadership(gid, uid, next.user_id);
    }
    await q('delete from group_members where group_id=$1 and user_id=$2', [gid, uid]);
    // their entries in this group's open challenges go too
    await q(`delete from challenge_entries e using challenges c where e.challenge_id=c.id and c.group_id=$1 and c.status='open' and e.user_id=$2`, [gid, uid]);
    await event(gid, uid, uid === req.uid ? 'left' : 'removed');
    return { ok: true };
  });

  app.get('/v1/groups/:id/feed', { onRequest: auth }, async (req) => {
    const gid = idParam(req.params.id);
    await requireMember(gid, req.uid);
    const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
    const rows = await q(`select e.*, u.handle, u.display_name, u.avatar from group_events e left join users u on u.id=e.user_id
      where e.group_id=$1 and e.id < $2 order by e.id desc limit 40`, [gid, before]);
    return { items: rows.map((r) => ({ id: Number(r.id), kind: r.kind, at: r.created_at, ...r.payload,
      user: r.user_id ? { id: r.user_id, handle: r.handle, displayName: r.display_name, avatar: r.avatar } : null })) };
  });

  // ---------- leaderboards ----------
  const LB_METRICS = { km: 'distance_m', rides: 'rides', days: 'ride_days', climb: 'climb_m', new: 'new_m', time: 'moving_s' };
  app.get('/v1/groups/:id/leaderboard', { onRequest: auth }, async (req) => {
    const gid = idParam(req.params.id);
    await requireMember(gid, req.uid);
    const period = ['week', 'month', 'all'].includes(req.query.period) ? req.query.period : 'week';
    const metric = LB_METRICS[req.query.metric] ? req.query.metric : 'km';
    const since = periodStart(period, now());
    const people = await q(`select u.* from group_members m join users u on u.id=m.user_id where m.group_id=$1`, [gid]);
    const rides = await q(`select user_id, start_at, distance_m, moving_s, climb_m, new_m from rides where user_id = any($1::uuid[]) and start_at >= $2 and not flagged`,
      [people.map((p) => p.id), new Date(since).toISOString()]);
    const agg = new Map(people.map((p) => [p.id, { value: 0, days: new Set(), rides: 0 }]));
    for (const r of rides) {
      const a = agg.get(r.user_id);
      a.rides++; a.days.add(new Date(ms(r.start_at) + 3.5 * 3600_000).toISOString().slice(0, 10));
      if (metric === 'km') a.value += r.distance_m / 1000;
      else if (metric === 'climb') a.value += r.climb_m || 0;
      else if (metric === 'new') a.value += (r.new_m || 0) / 1000;
      else if (metric === 'time') a.value += (r.moving_s || 0) / 3600;
    }
    const rows = people.map((p) => {
      const a = agg.get(p.id);
      const value = metric === 'rides' ? a.rides : metric === 'days' ? a.days.size : Math.round(a.value * 10) / 10;
      return { user: publicUser(p), value, rides: a.rides, me: p.id === req.uid };
    }).sort((x, y) => y.value - x.value || x.user.displayName.localeCompare(y.user.displayName));
    let prev = null;
    rows.forEach((r, i) => { r.rank = prev && r.value === prev.value ? prev.rank : i + 1; prev = r; });
    return { period, metric, since: new Date(since).toISOString(), rows };
  });

  // ---------- challenges ----------
  app.get('/v1/challenge-presets', async () => ({
    presets: PRESETS.map((p) => ({ id: p.id, name: p.name, blurb: p.blurb, icon: p.icon, days: p.days, edit: p.edit || null, unit: UNITS[p.rule.metric],
      target: p.rule.target != null ? display(p.rule.metric, p.rule.target) : null, minKm: p.rule.filters?.min_ride_m ? p.rule.filters.min_ride_m / 1000 : null,
      goal: p.rule.goal, team: !!p.rule.team })),
  }));

  const userRides = async (uid, fromMs) => (await q(`select * from rides where user_id=$1 and start_at >= $2`, [uid, new Date(fromMs).toISOString()]))
    .map((r) => ({ id: r.id, start: ms(r.start_at), end: ms(r.end_at), distance_m: r.distance_m, moving_s: r.moving_s, climb_m: r.climb_m || 0, new_m: r.new_m || 0, avg_kmh: r.avg_kmh, flagged: r.flagged }));
  const win = (c, e) => ({ startsAt: ms(c.starts_at), endsAt: ms(c.ends_at), joinedAt: ms(e.joined_at) });

  // recompute entries (all, or only `onlyUser`) + ranks + team total; returns what changed for notifications
  async function recompute(c, onlyUser = null) {
    const rule = c.rule;
    const entries = await q('select * from challenge_entries where challenge_id=$1', [c.id]);
    const changes = { finished: [], half: [] };
    const perUser = [];
    for (const e of entries) {
      const rides = await userRides(e.user_id, ms(c.starts_at));
      perUser.push({ userId: e.user_id, rides, window: win(c, e) });
      if (onlyUser && e.user_id !== onlyUser) continue;
      const r = evaluate(rule, rides, win(c, e));
      const fin = r.finishedAt != null ? new Date(r.finishedAt).toISOString() : null;
      if (!rule.team && fin && !e.finished_at) changes.finished.push(e.user_id);
      const half = rule.goal === 'reach_target' && !rule.team && rule.target && r.value >= rule.target / 2 && r.value < rule.target && !e.half_notified;
      if (half) changes.half.push(e.user_id);
      await q(`update challenge_entries set value=$3, finished_at=$4, riding_s=$5, distance_m=$6, avg_kmh=$7, ride_ids=$8, half_notified = half_notified or $9
        where challenge_id=$1 and user_id=$2`, [c.id, e.user_id, r.value, fin, r.ridingS, r.distanceM, r.avgKmh, r.rideIds, half]);
    }
    const fresh = await q('select * from challenge_entries where challenge_id=$1', [c.id]);
    const ranked = rank(fresh.map((e) => ({ id: e.user_id, value: e.value, finishedAt: ms(e.finished_at) })), rule);
    for (const e of ranked) await q('update challenge_entries set rank=$3 where challenge_id=$1 and user_id=$2', [c.id, e.id, e.rank]);
    if (rule.team) {
      const t = evaluateTeam(rule, perUser);
      if (t.finishedAt && !c.team_finished_at) changes.teamDone = true;
      await q('update challenges set team_value=$2, team_finished_at=coalesce(team_finished_at, $3) where id=$1', [c.id, t.value, t.finishedAt ? new Date(t.finishedAt).toISOString() : null]);
    }
    return changes;
  }

  const cPublic = (c) => ({ id: c.id, title: c.title, preset: c.preset, groupId: c.group_id });
  async function notifyChanges(c, changes, actorId) {
    if (!changes.finished.length && !changes.half.length && !changes.teamDone) return;
    const entrants = await q('select user_id from challenge_entries where challenge_id=$1', [c.id]);
    for (const uid of changes.finished) {
      const u = await userRow(uid);
      const r = await one('select rank from challenge_entries where challenge_id=$1 and user_id=$2', [c.id, uid]);
      for (const e of entrants) if (e.user_id !== uid) await inbox(e.user_id, 'challenge_finish', { challenge: cPublic(c), from: publicUser(u), rank: r?.rank });
      if (c.group_id) await event(c.group_id, uid, 'challenge_finish', { challenge: cPublic(c), rank: r?.rank });
    }
    for (const uid of changes.half) await inbox(uid, 'challenge_half', { challenge: cPublic(c) });
    if (changes.teamDone) {
      for (const e of entrants) await inbox(e.user_id, 'challenge_team_done', { challenge: cPublic(c), lastBy: actorId });
      if (c.group_id) await event(c.group_id, actorId, 'challenge_team_done', { challenge: cPublic(c) });
    }
  }

  // after a rider uploads rides: new-ride feed items + progress in their open challenges (returned for the app's toast)
  async function afterRides(uid, newRides) {
    if (newRides.length) {
      const groups = await q('select group_id, joined_at from group_members where user_id=$1', [uid]);
      for (const r of newRides) {
        if (r.distanceM < 2000 || r.flagged) continue;
        for (const g of groups) if (r.startAt >= ms(g.joined_at)) await event(g.group_id, uid, 'ride', { rideId: r.id, km: Math.round(r.distanceM / 100) / 10, at: new Date(r.startAt).toISOString() });
      }
    }
    const open = await q(`select c.* from challenges c join challenge_entries e on e.challenge_id=c.id
      where e.user_id=$1 and c.status='open' and c.starts_at <= $2`, [uid, ts()]);
    const out = [];
    for (const c of open) {
      const before = await one('select value from challenge_entries where challenge_id=$1 and user_id=$2', [c.id, uid]);
      const changes = await recompute(c, uid);
      await notifyChanges(c, changes, uid);
      const e = await one('select * from challenge_entries where challenge_id=$1 and user_id=$2', [c.id, uid]);
      const cnt = await one('select count(*)::int n from challenge_entries where challenge_id=$1', [c.id]);
      const team = c.rule.team ? await one('select team_value from challenges where id=$1', [c.id]) : null;
      if (e.value !== before.value || changes.finished.includes(uid)) {
        out.push({ id: c.id, title: c.title, unit: UNITS[c.rule.metric], goal: c.rule.goal, team: !!c.rule.team,
          value: display(c.rule.metric, c.rule.team ? team.team_value : e.value), gained: display(c.rule.metric, e.value - before.value),
          target: c.rule.target != null ? display(c.rule.metric, c.rule.target) : null,
          finished: !!e.finished_at, justFinished: changes.finished.includes(uid), rank: e.rank, of: cnt.n });
      }
    }
    return out;
  }

  // close finished challenges (results + notifications) and send 24-hour reminders
  async function closeDue() {
    const t = ts();
    const due = await q(`select * from challenges where status='open' and ends_at <= $1`, [t]);
    for (const c of due) {
      await recompute(c);
      await q(`update challenges set status='closed', closed_at=$2 where id=$1`, [c.id, t]);
      const entries = await q(`select e.*, u.handle, u.display_name, u.avatar from challenge_entries e join users u on u.id=e.user_id where e.challenge_id=$1 order by e.rank nulls last`, [c.id]);
      const winner = entries.find((e) => e.rank === 1);
      const top = entries.filter((e) => e.rank && e.rank <= 3).map((e) => ({ rank: e.rank, user: { id: e.user_id, handle: e.handle, displayName: e.display_name, avatar: e.avatar } }));
      for (const e of entries) await inbox(e.user_id, 'challenge_result', { challenge: cPublic(c), rank: e.rank, of: entries.length, finished: !!e.finished_at,
        winner: winner ? { id: winner.user_id, handle: winner.handle, displayName: winner.display_name, avatar: winner.avatar } : null });
      if (c.group_id) await event(c.group_id, winner?.user_id || null, 'challenge_closed', { challenge: cPublic(c), top });
    }
    const soon = await q(`select * from challenges where status='open' and not reminded and ends_at > $1 and ends_at <= $2 and ends_at - starts_at > interval '36 hours'`,
      [t, new Date(now() + 86400_000).toISOString()]);
    for (const c of soon) {
      const entries = await q('select user_id from challenge_entries where challenge_id=$1 and finished_at is null', [c.id]);
      for (const e of entries) await inbox(e.user_id, 'challenge_soon', { challenge: cPublic(c), endsAt: c.ends_at });
      await q('update challenges set reminded=true where id=$1', [c.id]);
    }
    return due.length;
  }

  async function canSee(c, uid) {
    if (c.group_id) return !!(await member(c.group_id, uid));
    if (c.created_by === uid) return true;
    return !!(await one('select 1 from challenge_invites where challenge_id=$1 and user_id=$2', [c.id, uid]))
      || !!(await one('select 1 from challenge_entries where challenge_id=$1 and user_id=$2', [c.id, uid]));
  }

  function parseWindow(b) {
    const start = b.startsAt ? Number(b.startsAt) : now();
    const end = b.endsAt ? Number(b.endsAt) : start + (Number(b.days) || 7) * 86400_000;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw bad('dates', 'The end must be after the start');
    if (end - start > 92 * 86400_000) throw bad('dates', 'Challenges can last up to 3 months');
    if (end < now()) throw bad('dates', 'That end date has passed');
    if (start > now() + 60 * 86400_000) throw bad('dates', 'Start within the next two months');
    return { start, end };
  }
  async function createChallenge(uid, b, groupId) {
    const p = PRESET_BY_ID[b.preset];
    if (!p) throw bad('preset', 'Unknown challenge type');
    const rule = ruleFromPreset(b.preset, { target: b.target, minKm: b.minKm });
    if (!rule) throw bad('target', 'Check the goal number');
    if (rule.team && !groupId) throw bad('team', 'Team goals are for groups');
    const { start, end } = parseWindow(b);
    const title = (b.title || '').trim().slice(0, 60) || p.title(rule);
    const c = await one(`insert into challenges (group_id, created_by, preset, rule, title, starts_at, ends_at, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
      [groupId, uid, p.id, JSON.stringify(rule), title, new Date(start).toISOString(), new Date(end).toISOString(), ts()]);
    await q('insert into challenge_entries (challenge_id, user_id, joined_at) values ($1,$2,$3)', [c.id, uid, ts()]);
    const me = await userRow(uid);
    return { c, me };
  }

  app.post('/v1/groups/:id/challenges', { onRequest: auth, schema: { body: { type: 'object', required: ['preset'] } } }, async (req) => {
    const gid = idParam(req.params.id);
    await requireMember(gid, req.uid);
    const { c, me } = await createChallenge(req.uid, req.body, gid);
    await event(gid, req.uid, 'challenge_new', { challenge: cPublic(c) });
    const others = await q('select user_id from group_members where group_id=$1 and user_id<>$2', [gid, req.uid]);
    const g = await one('select * from groups where id=$1', [gid]);
    for (const o of others) await inbox(o.user_id, 'challenge_new', { challenge: cPublic(c), from: publicUser(me), group: groupPublic(g) });
    return challengeDetail(c.id, req.uid);
  });

  // friends challenge: invite mutual friends directly, no group needed
  app.post('/v1/challenges', { onRequest: auth, schema: { body: { type: 'object', required: ['preset', 'inviteUserIds'], properties: {
    inviteUserIds: { type: 'array', minItems: 1, maxItems: MAX_INVITES, items: { type: 'string' } } } } } }, async (req) => {
    const ids = [...new Set(req.body.inviteUserIds.map(idParam))].filter((id) => id !== req.uid);
    const friends = await q(`select a.followee_id id from follows a join follows b on b.follower_id=a.followee_id and b.followee_id=a.follower_id
      where a.follower_id=$1 and a.followee_id = any($2::uuid[])`, [req.uid, ids]);
    if (friends.length !== ids.length || !ids.length) throw bad('not_friends', 'You can only challenge friends (people who follow you back)');
    const { c, me } = await createChallenge(req.uid, req.body, null);
    for (const f of friends) {
      await q('insert into challenge_invites (challenge_id, user_id) values ($1,$2) on conflict do nothing', [c.id, f.id]);
      await inbox(f.id, 'challenge_invite', { challenge: cPublic(c), from: publicUser(me) });
    }
    return challengeDetail(c.id, req.uid);
  });

  async function challengeList(uid, where, params) {
    const rows = await q(`select c.*, g.name group_name, g.color group_color,
        (select count(*)::int from challenge_entries x where x.challenge_id=c.id) entrants,
        e.value my_value, e.rank my_rank, e.finished_at my_finished, e.joined_at my_joined
      from challenges c left join groups g on g.id=c.group_id
      left join challenge_entries e on e.challenge_id=c.id and e.user_id=$1
      where ${where} order by (c.status='open') desc, c.ends_at ${params.closed ? 'desc' : 'asc'} limit 60`, [uid, ...params.args]);
    return rows.map((c) => ({ ...summary(c), group: c.group_id ? { id: c.group_id, name: c.group_name, color: c.group_color } : null, entrants: c.entrants,
      me: c.my_joined ? { value: display(c.rule.metric, c.my_value), rank: c.my_rank, finished: !!c.my_finished } : null }));
  }
  const summary = (c) => ({ id: c.id, title: c.title, preset: c.preset, status: c.status, startsAt: c.starts_at, endsAt: c.ends_at, team: !!c.rule.team,
    unit: UNITS[c.rule.metric], goal: c.rule.goal, target: c.rule.target != null ? display(c.rule.metric, c.rule.target) : null,
    teamValue: c.rule.team ? display(c.rule.metric, c.team_value || 0) : null, minKm: c.rule.filters?.min_ride_m ? c.rule.filters.min_ride_m / 1000 : null });

  // challenges visible to me: my groups' + friends challenges I created / was invited to
  app.get('/v1/challenges', { onRequest: auth }, async (req) => {
    await closeDue();
    const closed = req.query.status === 'closed';
    const list = await challengeList(req.uid, `c.status ${closed ? "in ('closed','cancelled')" : "= 'open'"} and (
      c.group_id in (select group_id from group_members where user_id=$1)
      or c.created_by=$1 or exists(select 1 from challenge_invites i where i.challenge_id=c.id and i.user_id=$1)
      or exists(select 1 from challenge_entries x where x.challenge_id=c.id and x.user_id=$1))`, { args: [], closed });
    return { challenges: list };
  });

  app.get('/v1/groups/:id/challenges', { onRequest: auth }, async (req) => {
    const gid = idParam(req.params.id);
    await requireMember(gid, req.uid);
    await closeDue();
    return { challenges: await challengeList(req.uid, 'c.group_id=$2', { args: [gid] }) };
  });

  async function challengeDetail(cid, uid) {
    const c = await one('select c.*, g.name group_name, g.color group_color from challenges c left join groups g on g.id=c.group_id where c.id=$1', [cid]);
    if (!c || !(await canSee(c, uid))) throw notFound();
    const rows = await q(`select e.*, u.handle, u.display_name, u.avatar from challenge_entries e join users u on u.id=e.user_id where e.challenge_id=$1`, [cid]);
    const ranked = rows.sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || b.value - a.value);
    const startsAt = ms(c.starts_at);
    const entries = ranked.map((e) => ({
      user: { id: e.user_id, handle: e.handle, displayName: e.display_name, avatar: e.avatar }, me: e.user_id === uid,
      value: display(c.rule.metric, e.value), rank: e.rank, finishedAt: e.finished_at, joinedAt: e.joined_at,
      timeToFinishS: e.finished_at ? Math.round((ms(e.finished_at) - Math.max(startsAt, ms(e.joined_at) <= startsAt + 86400_000 ? startsAt : ms(e.joined_at))) / 1000) : null,
      ridingS: e.riding_s, distanceKm: Math.round(e.distance_m / 100) / 10, avgKmh: e.avg_kmh, rides: e.ride_ids.length }));
    const mine = rows.find((e) => e.user_id === uid);
    const invited = c.group_id ? [] : await q('select u.* from challenge_invites i join users u on u.id=i.user_id where i.challenge_id=$1', [cid]);
    const creator = c.created_by ? await userRow(c.created_by) : null;
    const leader = c.group_id ? await one(`select user_id from group_members where group_id=$1 and role='leader'`, [c.group_id]) : null;
    return {
      challenge: { ...summary(c), group: c.group_id ? { id: c.group_id, name: c.group_name, color: c.group_color } : null, createdBy: creator ? publicUser(creator) : null,
        rule: c.rule, closedAt: c.closed_at, teamFinishedAt: c.team_finished_at },
      entries, joined: !!mine, canJoin: !mine && c.status === 'open' && ms(c.ends_at) > now(),
      canCancel: c.status === 'open' && (c.created_by === uid || leader?.user_id === uid),
      invited: invited.map((u) => ({ ...publicUser(u), joined: rows.some((e) => e.user_id === u.id) })),
    };
  }

  app.get('/v1/challenges/:id', { onRequest: auth }, async (req) => {
    await closeDue();
    return challengeDetail(idParam(req.params.id), req.uid);
  });

  app.post('/v1/challenges/:id/join', { onRequest: auth }, async (req) => {
    const cid = idParam(req.params.id);
    const c = await one('select * from challenges where id=$1', [cid]);
    if (!c || !(await canSee(c, req.uid))) throw notFound();
    if (c.status !== 'open' || ms(c.ends_at) <= now()) throw bad('closed', 'This challenge has ended');
    await q('insert into challenge_entries (challenge_id, user_id, joined_at) values ($1,$2,$3) on conflict do nothing', [cid, req.uid, ts()]);
    const changes = await recompute(c, req.uid);
    await notifyChanges(c, changes, req.uid);
    if (c.created_by && c.created_by !== req.uid) {
      const me = await userRow(req.uid);
      await inbox(c.created_by, 'challenge_joined', { challenge: cPublic(c), from: publicUser(me) });
    }
    return challengeDetail(cid, req.uid);
  });

  app.delete('/v1/challenges/:id/join', { onRequest: auth }, async (req) => {
    const cid = idParam(req.params.id);
    const c = await one('select * from challenges where id=$1', [cid]);
    if (!c || c.status !== 'open') throw notFound();
    await q('delete from challenge_entries where challenge_id=$1 and user_id=$2', [cid, req.uid]);
    await recompute(c);
    return { ok: true };
  });

  app.delete('/v1/challenges/:id', { onRequest: auth }, async (req) => {
    const cid = idParam(req.params.id);
    const c = await one('select * from challenges where id=$1', [cid]);
    if (!c || !(await canSee(c, req.uid))) throw notFound();
    const leader = c.group_id ? await member(c.group_id, req.uid) : null;
    if (c.created_by !== req.uid && leader?.role !== 'leader') throw forbid('Only the creator or the group leader can cancel it');
    await q(`update challenges set status='cancelled', closed_at=$2 where id=$1 and status='open'`, [cid, ts()]);
    return { ok: true };
  });

  // join links: https://ridemap.kharejikala.com/j/<code> → open the app (or get it)
  app.get('/j/:code', async (req, reply) => {
    const code = String(req.params.code).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
    const g = await one('select g.name, (select count(*)::int from group_members m where m.group_id=g.id) n from groups g where invite_code=$1', [code]);
    const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
    reply.type('text/html; charset=utf-8').send(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1">
<title>${g ? `Join ${esc(g.name)} on RideMap` : 'RideMap'}</title>
<body style="font:16px -apple-system,Segoe UI,Roboto,sans-serif;background:#0A1020;color:#fff;text-align:center;padding:48px 20px">
<div style="font-size:56px">🚴</div><h1 style="margin:8px 0">${g ? esc(g.name) : 'Group not found'}</h1>
<p style="color:#98989f">${g ? `${g.n} rider${g.n === 1 ? '' : 's'} · invite code <b style="color:#C6F432;letter-spacing:2px">${esc(code)}</b>` : 'The invite code may have been reset.'}</p>
${g ? `<a href="ridemap://join/${esc(code)}" style="display:inline-block;margin:18px 0;padding:14px 30px;border-radius:999px;background:#a6ff00;color:#000;font-weight:700;text-decoration:none">Open in RideMap &amp; join</a>` : ''}
<p style="color:#98989f;font-size:14px">In the app: Activity → Groups → Join with code</p>
<p><a style="color:#00e0ff" href="https://github.com/HamidTanhaei/ridemap/releases/latest/download/RideMap.apk">Get the app (Android)</a></p></body>`);
  });

  return { afterRides, closeDue };
}
