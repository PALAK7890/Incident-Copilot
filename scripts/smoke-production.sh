#!/usr/bin/env bash
set -euo pipefail

# Use disposable services and credentials, including on a machine with a local development stack.
scratch=$(mktemp -d)
export INCIDENT_ENV_FILE="$scratch/settings"
export INCIDENT_IMAGE="${INCIDENT_IMAGE:-incident-copilot:smoke}"
port="${SMOKE_PORT:-18080}"
origin=https://dashboard.example.test
cat > "$INCIDENT_ENV_FILE" <<EOF
POSTGRES_PASSWORD=smoke-only
DATABASE_URL=postgres://incident:smoke-only@db:5432/incident_copilot
CORS_ORIGINS=$origin
TRUST_PROXY=0
PORT=$port
GITHUB_TOKEN=
LLM_API_KEY=
EOF
compose=(docker compose --project-name "incident-deploy-test-$$" --env-file "$INCIDENT_ENV_FILE" -f docker-compose.prod.yml)
cleanup() {
  "${compose[@]}" down -v --remove-orphans
  rm -rf "$scratch"
}
trap cleanup EXIT

# D18 Inspect the whole image filesystem. The default runtime user is checked separately.
docker run --rm --user 0 --entrypoint sh "$INCIDENT_IMAGE" -ec '
  test -f /app/dist/src/server.js && test -f /app/dist/src/migrate.js && test -d /app/db
  test -z "$(find / -xdev \( -name ".env" -o -name ".env.*" -o \( -type d \( -name test -o -name tests -o -name __tests__ -o -path "*/eval/recordings" \) \) \) -print -quit)"
  test ! -e /app/node_modules/typescript && test ! -e /app/node_modules/three
'

# D19 Missing production configuration must fail before the listener opens.
if docker run --rm -e NODE_ENV=production "$INCIDENT_IMAGE" >"$scratch/startup" 2>&1; then
  echo 'Expected invalid production startup to fail' >&2
  exit 1
else
  test "$?" = 1
fi
grep -Fqx 'Invalid production configuration: DATABASE_URL' "$scratch/startup"

"${compose[@]}" up -d --no-build --wait --wait-timeout 120
base="http://127.0.0.1:$port"
test "$(curl -sS -o /dev/null -w '%{http_code}' "$base/health")" = 200
test "$(curl -sS -o /dev/null -w '%{http_code}' "$base/incidents")" = 401
test "$(curl -sS -D "$scratch/headers" -o /dev/null -w '%{http_code}' -X OPTIONS \
  -H "Origin: $origin" -H 'Access-Control-Request-Method: GET' \
  -H 'Access-Control-Request-Headers: Authorization' "$base/incidents")" = 204
tr -d '\r' < "$scratch/headers" | grep -Fxiq "Access-Control-Allow-Origin: $origin"
"${compose[@]}" exec -T backend sh -ec 'test "$(id -un)" = node && awk "/^Uid:/ { exit (\$2 == 0) }" /proc/1/status'
echo 'D18 and D19 passed'
