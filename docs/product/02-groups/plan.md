# 02 — Groups, badge alerts and challenges (online features)

**Status:** Planned (2026-12-02), waiting on decisions in §10
**Owner:** Hamid · **App:** RideMap (web + Android APK) · **New:** `server/` (Node + Postgres)

## 1. Problem

RideMap is a solo app: trophies, streaks and records only motivate one rider. People ride more when friends are watching and when there's a shared goal. RideMap has no accounts and no server, so riders can't see each other, cheer each other on, or compete.

## 2. Goals / non-goals

**Goals**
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
| Member | see the group leaderboard | I can compete with friends |
| Member | see the results after a challenge ends: who finished, how fast, how long it took | it feels like a real race |
| Leader | remove a member, rename the group, pass leadership on | I can manage the group |

## 4. Product rules

**Accounts**
- Riders sign up with a display name and an avatar (emoji or photo). There is no password; the account is tied to the device (§6).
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

**Challenges**

| Type (phase) | Goal | Winner / ranking |
|---|---|---|
| `distance_by_date` (v1) | ride X km in total between start and deadline | finishers ordered by the moment they reached X, then non-finishers by km |
| `rides_by_date` (v1) | ride on N different days | as above |
| `climb_by_date` (v2) | climb X m in total | as above |
| `single_ride` (v2) | one ride of at least X km; the best average speed wins | by average speed of the best qualifying ride |

- The leader sets the title, type, target, start and end date/time, and an optional description.
- Members **join** before the deadline. Only rides that **start after the member joined** and inside the window count.
- **Result per person:**
  - Status: finished or not finished.
  - Total km.
  - Finished at: the time of the ride that crossed the target.
  - Time to finish: wall-clock time from the challenge start (or the member's join time) to finishing.
  - Riding time: moving time of the counted rides up to the target.
  - Average speed: distance divided by riding time.
  - Rank.
- **During the challenge:** a live progress board (bar per person), with notifications at 50 %, at finish, and 24 h before the deadline.
- **After the deadline:** the challenge closes and a results notification is sent ("Challenge finished: Ali 1st 🏆").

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
users          (id uuid pk, display_name text, avatar text, device_key_hash text, recovery_hash text,
                fcm_token text, created_at, last_seen_at)
groups         (id uuid pk, name text, invite_code text unique, leader_id uuid → users, created_at)
group_members  (group_id, user_id, role text check in ('leader','member'), joined_at, pk(group_id,user_id))
rides          (id text pk  -- app's ride id, user_id, start_at, end_at, distance_m int, moving_s int,
                avg_kmh real, climb_m int, new_m int, flags text[], created_at)
user_trophies  (user_id, trophy_id text, earned_at, ride_id, pk(user_id,trophy_id))
events         (id bigserial, group_id, user_id, kind text  -- badge|joined|challenge_*|ride
                , payload jsonb, created_at)                    -- the group feed
challenges     (id uuid pk, group_id, created_by, type text, title text, description text,
                target numeric, starts_at, ends_at, status text  -- open|closed|cancelled
                , created_at)
challenge_entries (challenge_id, user_id, joined_at, progress numeric, finished_at timestamptz,
                riding_s int, distance_m int, avg_kmh real, rank int, pk(challenge_id,user_id))
inbox          (id bigserial, user_id, event_id, read_at)      -- per-user notifications
```

- Leaderboards are SQL aggregates over `rides` filtered by membership and period. Add a materialized view only if they get slow.
- Challenge progress is recomputed for each entry when a ride is uploaded. `finished_at` is set once, by walking that user's counted rides in time order.

## 7. Privacy and fair play

- Only summaries are uploaded: start/end time, distance, moving time, average speed, climb, new-street metres. **No GPS track** by default.
- A later opt-in "share route with group" may upload a simplified line with the first and last 200 m cut off.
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
POST   /v1/groups                    {name}                               → group (caller = leader)
POST   /v1/groups/join               {code}
GET    /v1/groups | /v1/groups/:id  (members, my role)
PATCH  /v1/groups/:id                {name} | POST :id/invite:reset | POST :id/leader {userId}
DELETE /v1/groups/:id/members/:userId   (leader kicks / member leaves)
GET    /v1/groups/:id/feed?before=
GET    /v1/groups/:id/leaderboard?period=week|month|all&metric=km|rides|days|climb|new
POST   /v1/groups/:id/challenges     {type,title,target,startsAt,endsAt,description}
GET    /v1/groups/:id/challenges?status=open|closed
POST   /v1/challenges/:id/join | DELETE /v1/challenges/:id/join
GET    /v1/challenges/:id            (entries with progress / results)
GET    /v1/inbox?since=              | POST /v1/inbox:read
```

## 9. App changes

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
3. **S2 Groups:** create, join and leave; leader actions; Groups UI and deep links.
4. **S3 Sync and badge alerts:** outbox; rides and trophies upload; feed; inbox plus push fan-out.
5. **S4 Leaderboard:** periods and metrics, plus the UI.
6. **S5 Challenges:**
   - Create and join.
   - Live progress recompute.
   - Reminders, close job, results and podium UI.
   - Celebration hook.
7. **S6 Hardening:** fair-play flags, delete account, backups, load test with 50-member groups, ship.

**Definition of done for the feature:** two real phones in one group. A ride on phone A earns a badge, and phone B gets the notification. A 20 km challenge with both phones shows live progress, closes at the deadline, and shows correct per-person results (finish time, riding time, average speed).
