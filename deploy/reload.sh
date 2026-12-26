#!/bin/sh
# Updates the app to the newest image from the registry. Does not touch the databases.
set -e
cd /etc/docker/compose/tribes

TAG=latest docker-compose pull app
sed -i 's/^TAG=.*/TAG=latest/' .env
docker-compose up -d --no-deps app
