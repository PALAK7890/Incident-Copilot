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
RATE_LIMIT_IP_PER_MIN=1
EVENTS_PER_MIN_PER_PROJECT=1
PORT=$port
LOG_LEVEL=silent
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
  test -x /app/start-render.sh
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
# L38 The first unauthenticated GET consumed the single flood token. Preflight and
# the container health check share the listener and must remain available.
test "$(curl -sS -D "$scratch/limited-headers" -o "$scratch/limited-body" -w '%{http_code}' "$base/incidents")" = 429
tr -d '\r' < "$scratch/limited-headers" | grep -Eiq '^retry-after: [1-9][0-9]*$'
grep -Fq '"scope":"ip"' "$scratch/limited-body"
test "$(curl -sS -o /dev/null -w '%{http_code}' "$base/health")" = 200
# Use the container's loopback interface so this authenticated probe has its own IP budget.
"${compose[@]}" exec -T backend node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const output = execFileSync(process.execPath, ['dist/scripts/seed-demo.js', '--project-name', 'Smoke demo', '--allow-production'], {encoding:'utf8'});
const { apiKey } = JSON.parse(output.trimStart().split('\n')[0]);
const response = await fetch('http://127.0.0.1:' + process.env.PORT + '/incidents', {
  headers: {Authorization:'Bearer ' + apiKey}
});
assert.equal(response.status, 200);
const {incidents} = await response.json();
assert.equal(incidents.length, 14);
assert.ok(incidents.every(i => i.message.startsWith('[demo] ')));
JS
echo 'D18, D19, L38 and H31 passed'
