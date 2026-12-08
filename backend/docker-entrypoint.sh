#!/bin/sh
# Starts the API: checks the secrets, prepares the database, then runs the server.
set -e

if [ "${NODE_ENV}" = "production" ]; then
  if [ -z "${JWT_SECRET}" ] || [ "${#JWT_SECRET}" -lt 32 ]; then
    echo "ERROR: JWT_SECRET is missing or shorter than 32 characters."
    echo "Create a file named .env next to docker-compose.yml with a line like:"
    echo "  JWT_SECRET=<a long random text, 32 or more characters>"
    exit 1
  fi
fi

# The database may need a few more seconds after it reports ready; try the migrations for up to 30 seconds.
i=0
until node src/db/migrate.js; do
  i=$((i + 1))
  if [ "$i" -ge 15 ]; then
    echo "ERROR: the database migrations failed 15 times in a row. Is the database running?"
    exit 1
  fi
  echo "Database not ready yet, trying again in 2 seconds ($i/15)..."
  sleep 2
done

if [ "${SEED_DEMO:-true}" = "true" ]; then
  echo "Loading demo data (set SEED_DEMO=false to skip). Demo users have well-known passwords."
  node src/db/seed.js
  node src/db/seed-users.js
fi

exec node src/server.js