#!/usr/bin/env bash
# Replaces the local databases (docker-compose.yml) with production data.
# Production is only read.
#
# Usage: scripts/pull-prod-data.sh [influx] [mongo]   (default: both)
# Env:   PROD_HOST     tailnet host or IP, default "database"
#        PROD_MONGODB  URI of a user that can read the production database (mongo only)
set -euo pipefail

cd "$(dirname "$0")/.."

PROD_HOST="${PROD_HOST:-database}"
targets=("$@")
[ ${#targets[@]} -gt 0 ] || targets=(influx mongo)

pull_influx() {
  # Containers do not use the tailnet DNS, so resolve the name here.
  local address
  address="$(getent ahostsv4 "$PROD_HOST" | awk 'NR == 1 { print $1 }')"
  [ -n "$address" ] || { echo "Cannot resolve $PROD_HOST" >&2; exit 1; }

  docker compose exec -T influxdb rm -rf /tmp/backup
  docker compose exec -T influxdb influxd backup -portable -db tribes -host "$address:8088" /tmp/backup

  # Drop only after the backup succeeded: restore refuses an existing database.
  docker compose exec -T influxdb influx -execute 'DROP DATABASE tribes'
  docker compose exec -T influxdb influxd restore -portable -db tribes /tmp/backup
  docker compose exec -T influxdb rm -rf /tmp/backup
}

pull_mongo() {
  : "${PROD_MONGODB:?Set PROD_MONGODB to a production MongoDB URI}"
  export PROD_MONGODB

  # Dump to a file first, so a failed download leaves the local data intact.
  docker compose exec -T -e PROD_MONGODB mongo \
    sh -c 'mongodump --uri="$PROD_MONGODB" --gzip --archive=/tmp/prod.gz'
  docker compose exec -T mongo \
    mongorestore --gzip --archive=/tmp/prod.gz --drop --nsFrom='$db$.$collection$' --nsTo='tribes.$collection$'
  docker compose exec -T mongo rm -f /tmp/prod.gz
}

docker compose up -d

for target in "${targets[@]}"; do
  case "$target" in
    influx) pull_influx ;;
    mongo) pull_mongo ;;
    *) echo "Unknown target: $target" >&2; exit 1 ;;
  esac
done
