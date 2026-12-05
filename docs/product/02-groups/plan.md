# 02 — Friends, groups, badge celebrations and challenges (online features)

**Status:** Milestone 1 shipped 2026-12-02 (server + friends + celebrations) · redesigned to the "Kudos celebration screens" design in v1.0.37 (2026-12-03; adds Nudge + friend activity stats) · **Milestone 2 shipped 2026-12-06 (v1.0.56): groups, feed, leaderboards, challenges (group + friends + team goal)** — see §14
**Owner:** Hamid · **App:** RideMap (web + Android APK) · **New:** `server/` (Node + Postgres)

## 1. Problem

RideMap is a solo app: trophies, streaks and records only motivate one rider. People ride more when friends are watching and when there's a shared goal. RideMap has no accounts and no server, so riders can't see each other, cheer each other on, or compete.

## 2. Goals / non-goals

**Goals**
- **Friends.** Riders follow each other; mutual follows are friends. Followers are told about your new badges.
- **Celebrate.** On opening the app you're shown friends' new badges and can **Celebrate 🎉**; they're notified and see who celebrated when they open the app.
- **Groups.** Any rider can create a group and becomes its **leader**. Friends join with an invite link or code.
- **Badge alerts.** When a member earns a trophy, every other member is notified automatically and sees it in the group feed.
- **Compete.** Each group has a leaderboard (this week / this month / all time) by distance, rides, climb and new streets.
- **Challenges.** The leader creates a challenge, for example "ride 20 km by 15 Dec". Members choose to join. Progress updates automatically from their recorded rides.
- **Results.** Once a challenge ends, everyone sees a per-person result: finished or not, total km, the date and time they finished, riding time used, and average speed.
- Keep RideMap offline-first. Recording, matching and trophies keep working with no connection, and uploads are queued and retried.

**Non-goals (this plan)**
- Public/global leaderboards, following strangers, chat or comments. Emoji reactions are a possible stretch goal.
- Sharing the full route map with the group by default. Only ride **summaries** are uploaded; see §7.
- Paid features or prizes.
- An iOS app.

## 3. Users and stories

| As a… | I want to… | So that… |
|---|---|---|
| Rider | create a group and invite friends by a link | we ride "together" even when apart |
| Leader | create a challenge with a goal and a deadline | the group has a shared target |
| Member | join a challenge with one tap | my rides count toward it automatically |
| Member | get a notification when a friend earns a badge | I feel the pull to ride too |
| Rider | follow a friend by link/QR/handle | I hear about their badges |
| Rider | see a "Sara earned X — celebrate?" modal when I open the app, and tap Celebrate | I can cheer my friend in one tap |
| Rider | see "Ali celebrated your X badge" when I open the app | I feel noticed and keep riding |
| Rider | challenge selected friends without a group | quick 1-on-1 or small races |
| Member | see the group leaderboard | I can compete with friends |
| Member | see the results after a challenge ends: who finished, how fast, how long it took | it feels like a real race |
| Leader | remove a member, rename the group, pass leadership on | I can manage the group |

## 4. Product rules

**Accounts**
- Riders sign up with a display name, a unique **@handle** and an avatar (emoji or photo). There is no password; the account is tied to the device (§6).
- A one-time **recovery code** lets the rider move the account to a new phone. Phone-number login is a later option (§10).

**Groups**
- Up to 50 members. A rider can be in up to 10 groups.
- Roles are `leader` (one per group) and `member`. A leader who leaves must pass leadership on first, or the longest-standing member becomes leader.
- Join via an invite link `https://<domain>/j/<code>` or by typing the 6-character code. The leader can reset the code.

**Badge alerts**
- After a ride, the app uploads newly earned trophy ids. The server creates a `badge` event for each group the rider is in and notifies the other members. One notification is sent per rider per ride: "Sara earned **Half Century** 🏅" (or "Sara earned 3 awards").
- The feed card shows the badge art. Tapping it opens the trophy detail.
- Trophies earned before the rider joined a group are not announced.

**Competition**
- Group leaderboard periods: this week (Sat–Fri, Iran week), this month, all time.
- Metrics: km, rides, ride days, climb (m), new-street km.
- Rankings are calculated on the server from uploaded ride summaries.

**Challenges** — one generic engine, many kinds

Every challenge is stored as a **rule**: what to measure, how to combine rides, which rides count, and how to rank. New kinds of challenge are new rule presets, with no schema change and usually no new code.

```jsonc
// challenges.rule (jsonb), validated by a zod schema on the server
{
  "metric":   "distance_m" | "moving_s" | "climb_m" | "new_m" | "rides" | "ride_days" | "avg_kmh" | "max_ride_m",
  "aggregate":"sum" | "count" | "max" | "best_ride" | "streak_days",
  "target":   20000,                    // optional: a goal makes it a "reach X" race
  "goal":     "reach_target" | "most" | "best",   // race to target / highest total by deadline / best single value
  "rank_by":  "finished_at" | "value" | "avg_kmh" | "moving_s",
  "filters":  { "min_ride_m": 2000, "max_avg_kmh": 45, "hours": [5, 9],   // e.g. "morning rides only"
                "weekdays": [5], "per_day_cap_m": null },
  "scoring":  "rank" | "points",        // points = sum of per-ride points (future: mixed challenges)
  "team":     false                     // future: group total vs. individual
}
```

| Preset | Rule (short) | Ranking |
|---|---|---|
| Ride 20 km by a date (v1) | sum distance_m, reach_target 20000 | earliest to finish, then most km |
| Most km this week (v1) | sum distance_m, goal most | highest total |
| Ride on 10 different days (v1) | count ride_days, reach_target 10 | earliest to finish |
| Climb 1,000 m (v1) | sum climb_m, reach_target 1000 | earliest to finish |
| Fastest 10 km ride (v1) | best_ride avg_kmh, with filter min_ride_m 10000 | best average speed |
| Longest single ride (v1) | max max_ride_m, goal best | longest ride |
| Explore 5 km of new streets (v2) | sum new_m, reach_target 5000 | earliest to finish |
| 7-day streak (v2) | streak_days, reach_target 7 | earliest to finish |
| Early-bird month (v2) | count rides, with filter hours [5, 9] | most rides |
| Group goal: 500 km together (v2) | sum distance_m, team true | shared progress bar |

- **Engine:** one pure function `evaluate(rule, rides, window, joinedAt) → {value, finishedAt, ridingS, distanceM, avgKmh, qualifyingRideIds}`, plus `rank(entries, rule)`. It is shared by the server and Node tests, and covered by a test table per preset.
- **Creating a challenge:** the leader (or any friend; see Friends) picks a preset, then adjusts the target, dates and filters. An "Advanced" sheet exposes the raw rule fields.
- Members **join** before the deadline. Only rides that **start after the member joined** and inside the window, and that pass the filters, count.
- **Result per person:**
  - Status: finished or not finished.
  - Value: km, m or rides, depending on the rule.
  - Finished at.
  - Time to finish: wall-clock time from the window start (or the member's join time) to finishing.
  - Riding time and average speed of the counted rides.
  - Rank.
- **During the challenge:** a live progress board, with notifications at 50 %, at finish, and 24 h before the deadline.
- **After the deadline:** the challenge closes, ranks are frozen and a results notification is sent ("Challenge finished: Ali 1st 🏆").
- Challenges can belong to a **group** or be a direct **friends challenge**: you invite selected friends, and there's no group needed.

**Friends and following**
- Riders **follow** each other, Instagram-style. Following is one-way: if A follows B, A is told about B's badges. When both follow each other, they're **friends**. Friends can be invited to friends challenges and appear in a "Friends" leaderboard.
- **How to follow someone:**
  - their profile link or QR code (`/u/<handle>`),
  - their handle,
  - a group member list,
  - a "Follow back" button in notifications.
- **Following needs approval?** v1: no, follows are open and the user can remove followers. A "private account: approve followers" toggle is planned for v2.
- **Badge news goes to followers + group members**, de-duplicated so nobody gets the same badge twice.

**Celebrate a friend's badge (cheers)**
1. **When you open the app:** if someone you follow earned a badge since your last visit, a modal appears. It shows the big badge art with the shine and "**Sara** earned **Half Century** 🏅 — 2 h ago", with two buttons: **Celebrate 🎉** and **Later**.
   - Several new badges become one modal with a swipeable card per badge, up to 5, then "+3 more" which opens the feed.
2. **Celebrate:** confetti plays on your screen. The server records a `cheer` (one per user per badge) and notifies Sara: "🎉 **Ali** celebrated your **Half Century** badge".
   - **Later** keeps it in the feed, where you can still cheer.
   - A badge you've seen in the modal is never shown in a modal again.
3. **When Sara opens the app:** a modal shows her badge with the avatars of the people who celebrated: "**Ali** and **2 others** celebrated your **Half Century** 🎉". It has a "Say thanks 👋" button (optional, v2) and a "Follow back" button when Ali isn't followed.
   - Cheers are batched per badge, so ten friends make one modal, not ten.
   - Push notifications only fire for the first cheer, then at most once per hour per badge.
4. **Badge detail:** the badge page in Awards shows the cheers count and who cheered.
5. **Modal rules:**
   - Never during recording or measuring.
   - At most one modal per app open, celebrations-for-you first, then friends' badges.
   - Respect "Pause celebrations" in settings.

**Gamified celebrations**

Celebrating should feel like a game, not just a "like".

- **Celebration types.** Pick one of 4 reactions. Each has its own animation, haptic pattern and short sound (sound only if the phone isn't muted):

  | Reaction | Effect |
  |---|---|
  | 🎉 Party | confetti |
  | 🔥 On fire | flame burst |
  | 👏 Applause | ripple |
  | 🚀 Rocket | the badge launches upward with a trail |

  The friend sees the same animation when they open the "celebrated you" modal.

- **Cheer points (Kudos).**
  - Every celebration you give earns +5 Kudos. Every celebration you receive earns +10.
  - **First to cheer** within 1 hour of the badge earns a +10 bonus, shown with a "⚡ First!" tag on your avatar in the modal.
  - Kudos appear on your profile and give a small XP bonus later, once levels exist (01-gamification phase 3).
  - Abuse caps: one cheer per badge per person, and Kudos from cheers are limited to 100 a day.

- **Hold-to-power-up.**
  - Tapping Celebrate gives a normal cheer. Holding it charges a ring (the activity-ring style) for up to 1.5 s. Release at full charge for a **Mega celebration**: bigger animation, a "MEGA" label on the friend's side and 2× Kudos for both.
  - Limited to 3 Mega celebrations a day, so they stay special.

- **Combo.** When several friends' badges are waiting, celebrating them back to back builds a combo counter ("×3 combo!"). The counter shakes and the effects grow, and the last card shows "+35 Kudos" with the counter rolling up.

- **Cheer streak.** Celebrate at least one friend on consecutive days and a 💛 streak counter appears next to the 🔥 ride streak on your profile. Breaking it is gentle: no notifications nag about it.

- **Social trophies** (a new "Team Spirit" family in the trophy case, using the same badge art pipeline):

  | Trophy | Earned by |
  |---|---|
  | Cheerleader (bronze/silver/gold/platinum) | giving 10 / 50 / 200 / 1,000 celebrations |
  | Crowd Favourite (b/s/g/p) | receiving 10 / 50 / 200 / 1,000 celebrations |
  | Lightning Fan | being first to cheer 25 times |
  | Hype Squad | one badge of yours gets 10+ celebrations |
  | Good Friend | a 7-day cheer streak |
  | Rally | celebrating 5 friends in one combo |

  These are earned on the server, then synced into the local trophy case. They trigger the same Celebrate flow for followers.

- **"Celebrated you" modal as a reward moment:**
  - The badge returns with the shine.
  - Friends' avatars pop in one by one with their reaction icons, and the Kudos counter rolls up ("+40 Kudos").
  - A progress line toward the next social trophy appears ("12 / 50 to Crowd Favourite silver").
  - The modal ends with **Share** (share card with "Celebrated by 12 friends") and **Follow back** buttons.

- **Weekly "Top Supporters".** The friends/group leaderboards get a Kudos tab that ranks who celebrated most this week. The weekly #1 gets a temporary 👑 on their avatar.

- **Turn your friend's badge into a goal.** In the badge modal, under Celebrate, a "Race me to it" button starts a ready-made friends challenge toward the next tier of the same trophy family. This links celebrations to challenges.

## 5. Architecture

```
Android app / web (existing)            server/ (new)
 ├─ rides, matching, trophies (local)    ├─ Fastify API (Node 22, TypeScript)
 ├─ sync queue (IndexedDB "outbox")  ──► ├─ Postgres 17
 ├─ Groups UI (Activity → Groups)    ◄── ├─ jobs: challenge close, reminders, push fan-out (pg-boss)
 └─ push: FCM token / in-app inbox        └─ push: FCM HTTP v1 + in-app inbox
```

- **Monorepo:** `server/` lives in the ridemap repo, with its own `package.json`, `Dockerfile` and `docker-compose.yml` (api + postgres).
- **Stack:**
  - Fastify with zod schemas.
  - Kysely: typed SQL with plain migrations.
  - pg-boss for jobs; it runs on Postgres, so there's no Redis.
  - Vitest with a throwaway Postgres for tests.
- **API:** JSON over HTTPS under `/v1`, with auth by a JWT access token (15 min) plus a refresh token.
- **Offline sync:** every write from the app carries a client-generated id (ride id, event id), so retries are idempotent.
- **Notifications:**
  - Primary: **FCM**, using `@capacitor/push-notifications` in the APK.
  - Fallback: an **in-app inbox**, fetched when the app opens, plus a periodic check while recording/waiting, shown with the local-notifications plugin the app already has.
  - Google services can be unreliable in Iran (see risk R1). The inbox guarantees nothing is lost.
- **Hosting:** the Tehran server, which already runs Docker and Hermes, behind HTTPS on a subdomain (§10). Riders in Iran reach it fastest, and it avoids filtering of foreign hosts.
- **Backups:** nightly `pg_dump` to the existing backup flow.

## 6. Data model (Postgres)

```sql
users          (id uuid pk, handle citext unique, display_name text, avatar text, device_key_hash text,
                recovery_hash text, fcm_token text, celebrations_paused bool, created_at, last_seen_at)
follows        (follower_id → users, followee_id → users, created_at, pk(follower_id, followee_id))
               -- friends = mutual rows; view `friends(a,b)`
groups         (id uuid pk, name text, invite_code text unique, leader_id uuid → users, created_at)
group_members  (group_id, user_id, role text check in ('leader','member'), joined_at, pk(group_id,user_id))
rides          (id text pk  -- app's ride id, user_id, start_at, end_at, distance_m int, moving_s int,
                avg_kmh real, climb_m int, new_m int, flags text[], created_at)
user_trophies  (user_id, trophy_id text, earned_at, ride_id, pk(user_id,trophy_id))
events         (id bigserial, group_id, user_id, kind text  -- badge|joined|challenge_*|ride
                , payload jsonb, created_at)                    -- the group feed
challenges     (id uuid pk, group_id uuid null  -- null = friends challenge
                , created_by, preset text, rule jsonb  -- generic rule, see §4
                , title text, description text, starts_at, ends_at,
                status text  -- open|closed|cancelled
                , rule_version int, created_at)
challenge_invites (challenge_id, user_id)                       -- friends challenges only
challenge_entries (challenge_id, user_id, joined_at, value numeric, finished_at timestamptz,
                riding_s int, distance_m int, avg_kmh real, rank int, ride_ids text[],
                pk(challenge_id,user_id))
cheers         (trophy_owner_id, trophy_id, from_user_id, reaction text  -- party|fire|clap|rocket
                , mega bool, first bool, created_at, pk(trophy_owner_id, trophy_id, from_user_id))
kudos_ledger   (id bigserial, user_id, amount int, reason text  -- cheer_given|cheer_received|first|mega|combo
                , ref text, created_at)                         -- daily cap enforced on insert
user_social    (user_id pk, kudos int, cheer_streak int, best_cheer_streak int, last_cheer_day date,
                megas_today int, megas_day date)
seen           (user_id, kind text, ref text, seen_at, pk(user_id, kind, ref))  -- which modals were shown
inbox          (id bigserial, user_id, event_id, read_at)      -- per-user notifications
```

- Leaderboards are SQL aggregates over `rides` filtered by membership and period. Add a materialized view only if they get slow.
- Challenge progress is recomputed for each entry with the shared `evaluate(rule, …)` engine (`shared/challenge-engine.ts`, also bundled into the app for an instant local preview) when a ride is uploaded. `finished_at` is set once, by walking that user's counted rides in time order.

## 7. Privacy and fair play

- Only summaries are uploaded: start/end time, distance, moving time, average speed, climb, new-street metres. **No GPS track** by default.
- A later opt-in "share route with group" may upload a simplified line with the first and last 200 m cut off.
- Followers see your name, avatar and badges. Friends can also see ride summaries on the friends leaderboard. Users can remove followers and block users (blocked = no follow, no notifications, hidden in groups' feeds).
- Group members can see each other's display name, avatar, ride summaries, trophies and challenge results. Nothing is public outside the group.
- **Sanity checks on upload:**
  - Average speed must be at most 45 km/h; above that the ride is flagged and doesn't count for challenges.
  - The ride's distance must match its point count.
  - Moving time must be at most the wall time.
  - Flagged rides show an ⓘ to the group.
- Delete account: removes the user, their rides, trophies and memberships. Their past challenge results are anonymised as "Former member".

## 8. API (v1)

```
POST   /v1/auth/register            {displayName, avatar, deviceKey}      → tokens, recoveryCode
POST   /v1/auth/refresh | /recover
PATCH  /v1/me                        {displayName, avatar, fcmToken}
POST   /v1/rides:batch               [{id,startAt,endAt,distanceM,movingS,climbM,newM}]   (idempotent)
POST   /v1/trophies:batch            [{trophyId, earnedAt, rideId}]       → creates badge events
GET    /v1/users/:handle             (public profile: name, avatar, badge count, follow state)
POST   /v1/follows/:userId | DELETE /v1/follows/:userId | DELETE /v1/followers/:userId | POST /v1/blocks/:userId
GET    /v1/me/following | /v1/me/followers | /v1/me/friends
GET    /v1/me/pending                → {badgesFromFollowing:[…unseen], cheersForMe:[…grouped by badge]}  (drives the open-app modals)
POST   /v1/seen                      [{kind:'badge'|'cheers', ref}]
POST   /v1/cheers                    {ownerId, trophyId, reaction, mega, comboIndex}   (idempotent) → {kudos, first, combo, newTrophies}
GET    /v1/me/social                 (kudos, cheer streak, megas left today, social trophy progress)
GET    /v1/trophies/:ownerId/:trophyId/cheers
POST   /v1/groups                    {name}                               → group (caller = leader)
POST   /v1/groups/join               {code}
GET    /v1/groups | /v1/groups/:id  (members, my role)
PATCH  /v1/groups/:id                {name} | POST :id/invite:reset | POST :id/leader {userId}
DELETE /v1/groups/:id/members/:userId   (leader kicks / member leaves)
GET    /v1/groups/:id/feed?before=
GET    /v1/groups/:id/leaderboard?period=week|month|all&metric=km|rides|days|climb|new
GET    /v1/challenge-presets         (list of presets with default rules)
POST   /v1/groups/:id/challenges     {preset|rule, title, startsAt, endsAt, description}
POST   /v1/challenges                {preset|rule, title, startsAt, endsAt, inviteUserIds:[…]}   (friends challenge)
GET    /v1/groups/:id/challenges?status=open|closed
POST   /v1/challenges/:id/join | DELETE /v1/challenges/:id/join
GET    /v1/challenges/:id            (entries with progress / results)
GET    /v1/inbox?since=              | POST /v1/inbox:read
```

## 9. App changes

- **Open-app modals** (glass sheet, badge art with shine and confetti):
  - "Friends' new badges" with **Celebrate 🎉** / **Later**.
  - "Your friends celebrated you" with the avatars of the people who cheered and a **Follow back** button.
  - These are driven by `/v1/me/pending`, and never appear while recording or measuring.
- **Friends:**
  - Your profile shows the @handle, a QR code and a share link.
  - Follow by QR, link or handle.
  - Followers / Following / Friends lists.
  - Friend profile with their badges and a Follow/Unfollow button.
- **Activity → new "Groups" section:** a list of groups with unread dots, and buttons to create or join a group.
- **Group page:**
  - Header with name, members and invite/share.
  - Tabs: **Feed** (badge cards with art, joins, challenge news), **Leaderboard** (period and metric chips), **Challenges** (open/closed).
- **Challenge page:**
  - Goal, deadline countdown and a Join button.
  - Live board: one progress bar per person, in the ring colours.
  - After it closes, a **results table** per person: rank, ✓/✗, km, finished at, time to finish, riding time and average speed, plus a podium for the top 3.
- **Ride end:** the celebration also shows "+8.2 km in *Dec 20 km Challenge* (14.5 / 20)".
- **Sync:** an IndexedDB `outbox` store, flushed on ride end, on app open and on going online.
- **Onboarding:** a first visit to Groups asks for a name and avatar, then shows the recovery code once with a "save it" prompt.
- **Deep link:** `ridemap://join/<code>` and the https link open the join sheet.

## 10. Decisions needed from Hamid

1. **Domain/subdomain for the API**, e.g. `ridemap-api.kharejikala.com` behind the existing Cloudflare setup, or a new domain.
2. **Hosting:** the Tehran server (recommended for Iranian riders) or the Canada VPS.
3. **Login:** device account with a recovery code (recommended for v1: no SMS cost) or phone number + SMS code (needs an SMS provider such as Kavenegar).
4. **Push:** FCM needs a Firebase project. Hamid creates it and adds the `google-services.json` to repo secrets. Until then, the in-app inbox is used.

## 11. Risks

| # | Risk | Mitigation |
|---|---|---|
| R1 | FCM delivery to phones in Iran is unreliable | in-app inbox is the source of truth; a spike task tests FCM from Tehran early |
| R2 | Cheating (car rides, fake data) | speed and consistency checks, flagged rides excluded, friends-only groups |
| R3 | Offline uploads arrive late or out of order | idempotent ids; challenge progress recomputed from the full ride list, not incrementally |
| R4 | Time zones / week boundaries | store UTC; compute periods in Asia/Tehran; the week starts Saturday |
| R5 | One server = single point of failure | nightly backups; the app keeps working fully offline |

## 12. Phases

1. **S0 Decisions and spike:** §10 answers; FCM test from Iran.
2. **S1 Server skeleton:**
   - Fastify, Postgres, migrations, auth, tests.
   - Docker deploy to the chosen host with HTTPS.
   - CI for `server/`.
3. **S2 Friends and groups:**
   - Handles, follow/unfollow/block, and a profile with QR code.
   - Groups: create, join, leave and leader actions.
   - Deep links.
4. **S3 Sync, badge alerts and celebrations:**
   - Outbox; rides and trophies upload.
   - Badge news to followers and groups, de-duplicated.
   - Open-app modals: Celebrate and Celebrated-you.
   - Cheers.
   - Inbox plus push fan-out.
5. **S4 Leaderboard:** periods and metrics, plus the UI.
6. **S5 Challenges (generic rule engine):**
   - Presets.
   - Group and friends challenges.
   - Create and join.
   - Live progress recompute.
   - Reminders, close job, results and podium UI.
   - Celebration hook.
7. **S6 Hardening:** fair-play flags, delete account, backups, load test with 50-member groups, ship.

**Gamification acceptance:** a Mega 🚀 celebration shows the rocket on both phones; Kudos, the "⚡ First!" bonus and the combo counter update correctly; the 10th celebration given unlocks Cheerleader bronze, which then shows up in followers' Celebrate modals.

**Definition of done for the feature:** two real phones, B following A. A earns a badge. B opens the app, sees the modal and taps Celebrate. A gets the notification, and on opening the app sees "B celebrated your … badge". Then, with both phones in one group: A ride on phone A earns a badge, and phone B gets the notification. A 20 km challenge with both phones shows live progress, closes at the deadline, and shows correct per-person results (finish time, riding time, average speed).

## 13. Milestone 1 notes (2026-12-02)

**Decisions taken**, using the §10 recommendations since there was no answer yet:
- API at `ridemap.kharejikala.com`, on the Tehran host through the store nginx.
- Device account with a recovery code.
- In-app inbox for notifications; FCM is deferred until a Firebase project exists.

**Stack changes from §5:**
- Plain ESM JavaScript, not TypeScript, the same as the app.
- Fastify's built-in JSON-schema validation instead of zod.
- `pg` in production; PGlite (in-process Postgres) for tests and local dev, so no Docker is needed.
- No pg-boss yet: Milestone 1 has no scheduled jobs.

**Deploy:**
- `/srv/ridemap` (compose: `postgres:17-alpine` + api), published on `172.17.0.1:19310`, with a ufw rule for 172.16.0.0/12.
- Server block in kharejikala `deploy/tehran/nginx/default.conf.template` (commit 88fb14b3).
- Nightly `pg_dump` cron at 03:30, keeping 14 days.

**Open:**
- The Cloudflare DNS record `ridemap` → A 213.108.242.115, proxied, is an operator action.
- Groups UI, leaderboards and challenges.
- Top Supporters and "Race me to it".
- FCM push.
- Android App Links for https share links. Today the share page has an "Open in RideMap" `ridemap://` button.

## 14. Milestone 2 notes (2026-12-06) — groups, leaderboards, challenges

**Server** (`server/src/groups.js`, `server/src/challenges.js`, migration `005_groups_challenges.sql`):
- Groups: create (creator = leader), join by 6-char code or `/j/<code>` link page, leave, leader can rename / reset code / pass leadership / remove; a leaving leader hands over to the longest member; last one out deletes the group. Limits 50 members, 10 groups per rider.
- Feed (`group_events`): created, joined, left/removed, leader, ride (≥ 2 km, after joining), badge, challenge_new / finish / team_done / closed.
- Leaderboard: week (Sat–Fri Tehran) / month / all × km, rides, ride days, climb, new streets, riding time; ties share a rank; flagged rides excluded.
- Challenge engine = §4 rule JSON, 9 presets: distance race, most km, ride days, climb, fastest N-km ride, longest ride, explorer (new streets), early birds (5–9 am), **team goal** (shared total — collaboration beats competition for casual riders).
  Joining on day 1 counts that day's rides; later joins count from then on; > 45 km/h rides ignored.
- Live progress recomputed on every ride upload; `/v1/rides/batch` returns per-challenge progress so the app toasts "+12.3 km in “December 20 km race” · 12.3 / 20 km".
- Notifications (in-app inbox → phone notification): group_join, challenge_new / invite / joined / half / finish / team_done, 24 h reminder, results ("You won" / "#3 of 4"). Closing runs every minute (`closeDueChallenges`) and lazily on reads.
- Friends challenges: invite mutual friends directly (no group); invitees see it and join.
- `rides` + `ride_tracks` are hash-partitioned by user_id (see 04-server-save-routes).
- Tests: `server/test/groups.test.js` (10 tests incl. engine table); all 24 server tests pass.

**App** (`js/groups-ui.js`, hooked into social-ui): Activity → *Groups & challenges* card (running challenges with progress, my groups, Create / Join with code, All challenges);
group page (header + invite code + share, tabs Challenges / Ranking / Feed / Members, podium); new challenge (preset grid, goal, duration chips, name; friends picker for friends challenges);
challenge page (goal, countdown, my big number + bar, Join, live board, results with podium, ✓/✗, finished at, time to finish, riding time, avg speed; leave / cancel);
"Challenge friends" row on the Friends page; deep links `ridemap://join/<code>`, `?j=<code>`. e2e `pptr/groups-e2e.mjs` (12 checks + 10 screenshots).

**Still open:** FCM push (needs a Firebase project), Top Supporters tab, "Race me to it" from a badge modal, Android App Links for https share links.
