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
| `LLM_DETERMINISTIC_WEIGHT` | `0.4` | Share of the final score assigned to deterministic evidence (0–1) |
| `LLM_TIMEOUT_MS` | `30000` | Timeout in milliseconds per request |
| `LLM_MAX_TOKENS` | `1500` | Maximum response tokens |
| `LLM_MAX_SUSPECTS` | `5` | Number of deterministic suspects eligible for review |
| `LLM_MAX_PROMPT_CHARS` | `24000` | Character limit for the initial system and user prompt combined |

Reanalysis immediately restores deterministic ordering while the worker refreshes the evidence. A worker renews its database claim every 20 seconds. If it stops renewing, another worker can reclaim the job after one minute. Only the current owner can write the outcome. A takeover can repeat an external API call if the original worker stopped after sending it. When upgrading from an earlier version, drain old worker processes before applying the lease migration.

The prompt prioritizes matching files, truncates long patches, and drops lower-ranked candidates when necessary to fit the budget. Incident and repository text is placed inside escaped `<untrusted>` blocks. Recognized credential formats, including project API keys, are redacted in new event and suspect text before storage and again when preparing model prompts. The migration does not rewrite historical events. Model output is schema-validated, and unknown commit IDs and citations to files omitted from the prompt are discarded. Numbered citations must point to visible new-file lines in the supplied diff, including context and added lines. An invalid structured reply gets one retry. Only normalized, validated results are cached and stored. On failure, the deterministic shortlist remains available and the API returns a short error code.

If a rerun produces the same prompt, the worker reuses the cached result and reapplies it to the new shortlist. Incident detail includes `llmStatus`, `llmError`, `llmSummary`, `llmRootCause`, and `rankedAt`. Each suspect includes `deterministicScore` (the existing `score`), `llmConfidence`, `finalScore`, `llmReasoning`, and `citations`. With the default deterministic weight of 0.4, the final score is `0.4 × deterministic score + 0.6 × model confidence`, rounded to four decimals. Unmentioned commits receive zero model confidence. Equal final scores are ordered by higher deterministic score, then by newer commit time.

## Verify

Run `npm test` to compile and test the service. With `DATABASE_URL` configured and the migration applied, it also exercises the Express API against PostgreSQL. GitHub Actions runs both sets of checks.

## Evaluation

Build once with `npm run build`, then run `npm run eval:ci` for an offline benchmark. No database or provider credentials are required. CI uploads `eval/report.md` and `eval/report.json` together as the `deterministic-evaluation` artifact.

The 15 seeded, synthetic incidents in `eval/scenarios` each include a V8 stack trace and a window of competing commits with unified diffs. Twelve name a known culprit. The remaining three represent an outage, bad input, and a culprit outside the window. The fixture tests run the production scorer to verify each label. An easy case ranks the culprit first. A hard case ranks it lower or omits it from the shortlist.

On the initial fixtures the offline ranker finds 9 of 12 culprits at rank one and 10 of 12 in the top three, with mean reciprocal rank 0.7917. CI requires a top-three rate of 0.78. The three unanswerable cases contribute to the abstention rate only, using a top score below 0.5. Empty shortlists have a top score of zero. Difficulty labels are defined by this scorer, so the easy subset alone cannot establish generalization.

### Run a model comparison

The commands below use a key already supplied through the environment or a local `.env` file. Live and record runs send the fixture prompts to Anthropic and may incur charges.

```sh
npm run eval -- --mode=live --sweep --out=eval/report.md
npm run eval -- --mode=record --sweep --out=eval/report.md
npm run eval -- --mode=replay --recordings=eval/recordings --sweep --out=eval/report.md
```

Record mode writes one file per prompt hash (including a retry if needed). It saves model reply text, model name, and available token counts. Review the generated files before committing genuine recordings with `git add eval/recordings`. The directory ships empty except for `.gitkeep`. The test-only replies under `test/fixtures/synthetic-recordings` are synthetic. Live-model numbers have not been measured.

The report compares the two rankings on the same answerable incidents. A missing culprit contributes zero to top-one, top-three and mean reciprocal rank. The Wilson interval describes uncertainty in the top-three proportion. In deterministic mode both rows use the offline scores. A model failure is listed individually and its deterministic fallback remains in the denominator.

`--sweep` reuses the recorded judgments at weights 0, 0.25, 0.4, 0.5, 0.75, and 1. The recommendation maximizes top-three rate, then MRR, then proximity to the default 0.4. A deterministic-only sweep cannot distinguish blend weights. To use a tested recommendation, set `LLM_DETERMINISTIC_WEIGHT` and restart the service. A subsequent reanalysis applies the new weight even on a model cache hit.

Set `EVAL_PRICE_IN_PER_MTOK` and `EVAL_PRICE_OUT_PER_MTOK` to your USD prices per million tokens for a cost estimate. The report marks cost unavailable if a price or any call's token usage is missing. Live/record latency measures elapsed call time, including retries as separate calls. Replay can estimate the cost of the recorded usage. It spends no provider tokens and reports zero provider latency.

Use `--scenarios=dir` for another corpus, `--weight=0.7` for a single comparison, `--baseline=previous.json` to detect a drop greater than five percentage points in top-one or top-three rate, and `--min-top3=0.8` to set a floor. Compare baselines on the same corpus and settings. Exit code 1 indicates a failed quality gate, and 2 indicates invalid configuration, input, or a missing recording.
