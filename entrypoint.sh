#!/bin/sh
set -e

mkdir -p /app/data /app/server/.ssh
touch "$BUBO_AUTHORIZED_KEYS"

# Fetch feeds every 30 minutes. cron does not inherit the container's
# environment, so the database path is spelled out here, and the BUBO_
# settings (BUBO_ALLOW_PRIVATE_ADDRESSES above all) are saved for the
# fetcher to load: without them a feed on your own network would add fine
# and then never update.
export -p | grep ' BUBO_' > /app/worker.env || true
echo "*/30 * * * * . /app/worker.env; /usr/local/bin/bubo-worker --db=/app/data/bubo.db >> /var/log/bubo-worker.log 2>&1" | crontab -
# The worker's lines reach `docker logs` through this tail.
touch /var/log/bubo-worker.log
tail -n 0 -F /var/log/bubo-worker.log &
cron

cd /app/server
exec bubo-server
