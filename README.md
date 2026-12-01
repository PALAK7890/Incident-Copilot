# Incident Copilot

Incident Copilot is an on-call assistant designed to connect production errors to code changes. Phase 1 collects Node.js error events, groups them into incidents, and stores them in PostgreSQL. Phase 2 compares application stack frames with recent GitHub changes and returns a ranked shortlist of suspect commits.

## Run locally

Requires Node.js 22 or newer and Docker Compose.

```sh
cp .env.example .env
docker compose up -d --wait
npm ci
npm run build
npm run migrate
npm run project:create -- "Payments demo" PALAK7890/Incident-Copilot
npm start
```

The project command prints a project ID and a randomly generated API key. Save the key when it is printed. The database stores only its SHA-256 hash. The GitHub repository argument is optional and records the repository used for analysis.

## Send an error

Set `INCIDENT_API_KEY` to the key from the previous step, then run:

```sh
curl -sS http://localhost:3000/events \
  -H "Authorization: Bearer $INCIDENT_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"message":"Payment failed for order 123","stackTrace":"TypeError: Payment failed for order 123\n    at pay (/srv/src/payment.js:42:7)"}'
```

Event payloads also accept optional \`release\` (up to 100 characters) and \`environment\` (up to 50). Use a GitHub commit SHA, branch, or tag as the release to scope the search.

The response contains `eventId`, `incidentId`, and `eventCount`. Send the request again to increment the count for the same open incident.

| Method | Path | Result |
| --- | --- | --- |
| GET | `/health` | Database connectivity |
| POST | `/events` | Store an event and return its incident |
| GET | `/incidents` | List incidents for the authenticated project |
| GET | `/incidents/:id` | Return incident details and the latest event with parsed stack frames |
| POST | `/incidents/:id/resolve` | Mark an incident resolved |

All routes except `/health` require the project bearer key. The feed accepts `status=open` or `status=resolved`, `limit` (1–100, default 50), and `offset` (default 0).

## Grouping behavior

The fingerprint uses the error type, a message with numeric IDs and UUIDs normalized, and the first five application frames. Frame filenames and function names contribute to the fingerprint. Line and column numbers stay in the stored event for investigation. Without application frames, the fingerprint uses the normalized message and any error type in the stack header.

PostgreSQL persists each event and updates the incident count in one statement. A partial unique index allows one open incident per project and fingerprint. The next matching event after resolution opens a new incident and preserves the earlier incident's history.

## Verify

Run `npm test` to compile and test the service. With `DATABASE_URL` configured and the migration applied, it also exercises the Express API against PostgreSQL. GitHub Actions runs both sets of checks.
