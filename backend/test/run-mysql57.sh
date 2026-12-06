#!/usr/bin/env bash
set -euo pipefail

engine="${CONTAINER_ENGINE:-docker}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
password="$(node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))")"
jwt_secret="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")"
config_key="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))")"

db_container=
test_container=
cleanup() {
  if [[ -n "$test_container" ]]; then
    "$engine" container rm -fv "$test_container" >/dev/null || true
  fi
  if [[ -n "$db_container" ]]; then
    "$engine" container rm -fv "$db_container" >/dev/null || true
  fi
}
trap cleanup EXIT

db_container="$("$engine" run -d \
  -e MYSQL_DATABASE=flathub_test -e MYSQL_ROOT_PASSWORD="$password" -e MYSQL_ROOT_HOST=% \
  docker.io/library/mysql:5.7.44)"
for ((attempt = 1; attempt <= 60; attempt++)); do
  if "$engine" exec -e MYSQL_PWD="$password" "$db_container" \
    mysql --protocol=tcp -h 127.0.0.1 -uroot -Nse 'SELECT 1' flathub_test >/dev/null 2>&1; then
    break
  fi
  if ((attempt == 60)); then
    "$engine" logs --tail 20 "$db_container" >&2
    exit 1
  fi
  sleep 1
done

test_container="$("$engine" create --network "container:$db_container" --workdir /backend \
  -e DB_HOST=127.0.0.1 -e DB_PORT=3306 -e DB_NAME=flathub_test -e DB_USER=root -e DB_SSL=false \
  -e DB_PASSWORD="$password" -e SUPER_ADMIN_PASSWORD="$password" -e JWT_SECRET="$jwt_secret" \
  -e CONFIG_ENCRYPTION_KEY="$config_key" -e RUN_MYSQL_INTEGRATION=1 \
  "${TEST_NODE_IMAGE:-docker.io/library/node:22-bookworm}" \
  sh -ec 'npm ci --omit=dev --no-audit --no-fund && node --test test/*.test.js')"

tar -C "$root" -cf - backend/package.json backend/package-lock.json backend/src backend/scripts backend/migrations backend/test \
  | "$engine" cp - "$test_container:/"
"$engine" start -a "$test_container"
