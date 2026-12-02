# Incident Copilot

Incident Copilot is an on-call assistant designed to connect production errors to code changes. Phase 1 collects Node.js error events, groups them into incidents, and stores them in PostgreSQL. Phase 2 compares application stack frames with recent GitHub changes and returns a ranked shortlist of suspect commits. Phase 3 optionally reviews that shortlist with Anthropic and adds a root-cause hypothesis, reasoning, and diff citations.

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

Event payloads also accept optional `release` (up to 100 characters) and `environment` (up to 50). Use a GitHub commit SHA, branch, or tag as the release to scope the search.

The response contains `eventId`, `incidentId`, and `eventCount`. Send the request again to increment the count for the same open incident.

| Method | Path | Result |
| --- | --- | --- |
| GET | `/health` | Database connectivity |
| POST | `/events` | Store an event and return its incident |
| GET | `/incidents` | List incidents for the authenticated project |
| GET | `/incidents/:id` | Return incident details and the latest event with parsed stack frames |
| POST | `/incidents/:id/analyze` | Queue both stages and return 202, or return 409 while either stage is running |
| POST | `/incidents/:id/resolve` | Mark an incident resolved |

All routes except `/health` require the project bearer key. The feed accepts `status=open` or `status=resolved`, `limit` (1–100, default 50), and `offset` (default 0).

## Grouping behavior

The fingerprint uses the error type, a message with numeric IDs and UUIDs normalized, and the first five application frames. Frame filenames and function names contribute to the fingerprint. Line and column numbers stay in the stored event for investigation. Without application frames, the fingerprint uses the normalized message and any error type in the stack header.

PostgreSQL persists each event and updates the incident count in one statement. A partial unique index allows one open incident per project and fingerprint. The next matching event after resolution opens a new incident and preserves the earlier incident's history.

## GitHub analysis

Set `GITHUB_TOKEN` in `.env` before starting the server to enable GitHub analysis. A fine-grained token needs read access to repository contents. The API continues accepting events if the token is unset.

| Setting | Default | Purpose |
| --- | --- | --- |
| `GITHUB_TOKEN` | Unset | Authenticates GitHub API requests |
| `ANALYSIS_POLL_MS` | `5000` | Worker polling interval in milliseconds. Set to `0` to disable polling. |
| `ANALYSIS_LOOKBACK_DAYS` | `7` | Number of days to look back from the incident's first occurrence |
| `ANALYSIS_MAX_COMMITS` | `30` | Maximum commits to inspect per incident (up to 100) |
| `ANALYSIS_TOP_N` | `5` | Maximum number of suspects to keep |

New incidents begin in `pending` status. The worker claims one pending incident at a time and fetches recent commits through the incident's first-seen time. If the latest event has a release, GitHub limits results to commits reachable from that ref. The worker reads paginated commit details, with at most five GitHub requests in flight.

Incident detail includes `analysisStatus`, `analysisError`, `analyzedAt`, and a `suspects` array ordered by rank. Each suspect includes the commit metadata, score, and matching file and line evidence. A successful analysis with no matches returns an empty array. Reanalysis replaces the previous results on success. Failures expose short codes such as `no_github_repo` or `rate_limited`.

### Scoring

The first ten application frames contribute evidence. A matching file contributes 0.4, with 0.6 added if a changed line range covers the frame line within three lines of tolerance. For application frame index `i` starting at zero, divide its contribution by `i + 1`. The commit score is the sum capped at 1 and rounded to four decimal places. The shortlist excludes zero scores and sorts by descending score, newest commit time, and SHA.

## Model ranking

The worker runs this pipeline for each incident:

    event → deterministic GitHub shortlist → optional model review → blended rank

Set `LLM_API_KEY` in `.env` to enable model review. Without a key or any suspects, this stage is marked `skipped`. The other GitHub analysis settings still apply.

| Setting | Default | Purpose |
| --- | --- | --- |
| `LLM_API_KEY` | Unset | Anthropic API key |
| `LLM_MODEL` | `claude-sonnet-5-5` | Model sent to the Messages API |
| `LLM_TIMEOUT_MS` | `30000` | Timeout in milliseconds per request |
| `LLM_MAX_TOKENS` | `1500` | Maximum response tokens |
| `LLM_MAX_SUSPECTS` | `5` | Number of deterministic suspects eligible for review |
| `LLM_MAX_PROMPT_CHARS` | `24000` | Character limit for the initial system and user prompt combined |

Reanalysis immediately restores deterministic ordering while the worker refreshes the evidence. A worker renews its database claim every 20 seconds. If it stops renewing, another worker can reclaim the job after one minute. Only the current owner can write the outcome. A takeover can repeat an external API call if the original worker stopped after sending it. When upgrading from an earlier version, drain old worker processes before applying the lease migration.

The prompt prioritizes matching files, truncates long patches, and drops lower-ranked candidates when necessary to fit the budget. Incident and repository text is placed inside escaped `<untrusted>` blocks. Recognized credential formats, including project API keys, are redacted in new event and suspect text before storage and again when preparing model prompts. The migration does not rewrite historical events. Model output is schema-validated, and unknown commit IDs and citations to files omitted from the prompt are discarded. Numbered citations must point to visible new-file lines in the supplied diff, including context and added lines. An invalid structured reply gets one retry. Only normalized, validated results are cached and stored. On failure, the deterministic shortlist remains available and the API returns a short error code.

If a rerun produces the same prompt, the worker reuses the cached result and reapplies it to the new shortlist. Incident detail includes `llmStatus`, `llmError`, `llmSummary`, `llmRootCause`, and `rankedAt`. Each suspect includes `deterministicScore` (the existing `score`), `llmConfidence`, `finalScore`, `llmReasoning`, and `citations`. The final score is `0.4 × deterministic score + 0.6 × model confidence`, rounded to four decimals. Unmentioned commits receive zero model confidence. Equal final scores are ordered by higher deterministic score, then by newer commit time.

## Verify

Run `npm test` to compile and test the service. With `DATABASE_URL` configured and the migration applied, it also exercises the Express API against PostgreSQL. GitHub Actions runs both sets of checks.
