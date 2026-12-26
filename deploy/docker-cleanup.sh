#!/bin/sh
# /etc/cron.weekly/docker-cleanup: deletes images without a tag. Never deletes volumes, they hold the databases.
docker image prune --force
