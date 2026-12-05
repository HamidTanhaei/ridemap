#!/bin/sh
# Nightly RideMap DB backup (cron 03:30 on the Tehran host, installed at /srv/ridemap/backup.sh).
#  1. pg_dump (custom format) → /srv/ridemap/backups/ridemap-YYYY-MM-DD.dump, keep 14 days
#  2. integrity gate: the dump must list the core tables and not be tiny
#  3. off-site copy to the Canada VPS (write-only rrsync key; the VPS prunes after 30 days)
#  4. status.json for the daily health check (disk %, last dump, off-site ok)
set -eu
cd /srv/ridemap
F=backups/ridemap-$(date +%F).dump
docker compose exec -T postgres pg_dump -U ridemap -Fc ridemap > "$F.tmp"
SIZE=$(stat -c %s "$F.tmp")
TABLES=$(docker compose exec -T postgres pg_restore --list < "$F.tmp" | grep -cE 'TABLE DATA public (users|follows|rides|rides_p[0-9]+) ' || true)
if [ "$SIZE" -lt 4000 ] || [ "$TABLES" -lt 3 ]; then
  echo "$(date -Is) SUSPECT dump size=$SIZE tables=$TABLES — kept as $F.suspect"
  mv "$F.tmp" "$F.suspect"; OK=false
else
  mv "$F.tmp" "$F"; OK=true
fi
find backups -name "ridemap-*.dump*" -mtime +14 -delete
OFFSITE=false
if [ "$OK" = true ] && timeout 300 rsync -a -e "ssh -i $HOME/.ssh/ridemap_offsite_ed25519 -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20 -p 52222" \
    "$F" ubuntu@100.107.188.42:/; then OFFSITE=true; fi
DISK=$(df --output=pcent / | tail -1 | tr -dc 0-9)
printf '{"at":"%s","file":"%s","bytes":%s,"ok":%s,"offsite":%s,"disk_pct":%s}\n' "$(date -Is)" "$F" "$SIZE" "$OK" "$OFFSITE" "$DISK" > backups/status.json
echo "$(date -Is) dump=$F bytes=$SIZE ok=$OK offsite=$OFFSITE disk=$DISK%"
