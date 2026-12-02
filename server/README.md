# RideMap API

Node 22 + Fastify + Postgres 17. Plan: `docs/product/02-groups/plan.md`.

- Tests: `npm test` (in-process Postgres via PGlite, no Docker needed).
- Run locally: `DATABASE_URL=postgres://… API_SECRET=… npm start`.

## Production (Tehran host)
- Directory `/srv/ridemap` = this folder (rsync) + `.env` (`POSTGRES_PASSWORD`, `API_SECRET`, never committed) + `pgdata/`.
- `docker compose up -d --build` in `/srv/ridemap`.
- API on `172.17.0.1:19310` (docker0 only). The kharejikala store nginx serves `ridemap.kharejikala.com` → there
  (`deploy/tehran/nginx/default.conf.template` in the kharejikala repo).
- Backups: nightly `pg_dump` → `/srv/ridemap/backups` (cron on the host, keeps 14 days).
