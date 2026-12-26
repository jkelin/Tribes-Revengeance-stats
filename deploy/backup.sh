#!/bin/bash
# Daily backup of MongoDB and InfluxDB, started by tribes-backup.timer.
# Keeps as many days as fit into MAX_MB, but never fewer than KEEP_MIN.
# Restore: see the README.
set -euo pipefail
umask 077

DIR=/var/backups/tribes
MAX_MB=5000
KEEP_MIN=3
name=$(date +%Y-%m-%d_%H%M%S)
tmp="$DIR/.incomplete"

mkdir -p "$DIR"
exec 9> "$DIR/.lock"
flock -n 9 || { echo "Another backup is running" >&2; exit 1; }

cleanup() {
  rm -rf "$tmp"
  docker exec tribes_influxdb_1 rm -rf /tmp/backup || true
}
trap cleanup EXIT

rm -rf "$tmp"
mkdir "$tmp"

# A separate container, so the dump does not use the memory limit of the database.
# The table scan keeps the order of the documents, which the pages of related players depend on.
docker run --rm --network tribes_default -m 300m mongo:3.6 \
  mongodump --quiet --host mongo --db tribes --forceTableScan --gzip --archive > "$tmp/mongo.archive.gz"

docker exec tribes_influxdb_1 rm -rf /tmp/backup
docker exec tribes_influxdb_1 influxd backup -portable -db tribes /tmp/backup > "$tmp/influx.log" 2>&1
docker exec tribes_influxdb_1 tar -C /tmp/backup -cf - . > "$tmp/influx.tar"
rm "$tmp/influx.log"

cp /etc/docker/compose/tribes/docker-compose.yaml /etc/docker/compose/tribes/.env "$tmp/"

# Fail instead of keeping a broken backup.
gzip -t "$tmp/mongo.archive.gz"
[ "$(stat -c %s "$tmp/mongo.archive.gz")" -gt 1000000 ]
# No grep -q: it stops early and tar fails with a write error.
[ "$(tar -tf "$tmp/influx.tar" | grep -c '\.manifest$')" -gt 0 ]
(cd "$tmp" && sha256sum mongo.archive.gz influx.tar > SHA256SUMS)

mv "$tmp" "$DIR/$name"

# Delete the oldest backups until the rest fits.
while [ "$(du -sm "$DIR" | cut -f1)" -gt "$MAX_MB" ] && [ "$(ls -d "$DIR"/20* | wc -l)" -gt "$KEEP_MIN" ]; do
  oldest=$(ls -d "$DIR"/20* | head -1)
  echo "Deleting $oldest"
  rm -rf "$oldest"
done

echo "Backup $name: $(du -sm "$DIR/$name" | cut -f1) MB, $(ls -d "$DIR"/20* | wc -l) backups, $(du -sm "$DIR" | cut -f1) MB in total"
