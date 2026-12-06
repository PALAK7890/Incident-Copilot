# Incident Copilot

Incident Copilot is an on-call assistant designed to connect production errors to code changes. Phase 1 collects Node.js error events, groups them into incidents, and stores them in PostgreSQL. Phase 2 compares application stack frames with recent GitHub changes and returns a ranked shortlist of suspect commits. Phase 3 optionally reviews that shortlist with Anthropic or Groq and adds a root-cause hypothesis, reasoning, and diff citations.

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

## Deploying

Run the API and its background worker in one Node 22 container, store incidents and worker state in PostgreSQL with pgvector, and serve the dashboard as static files. Only the API connects to PostgreSQL. The browser sends its project bearer key directly to the endpoint entered in **Connect a project**.

### Render and Netlify

1. Import this repository into **Netlify**. Build from the repository root, set `NODE_VERSION=22`, use `npm run build --workspace incident-copilot-web` as the build command, and publish `web/dist`. Deploy the site and copy its HTTPS origin without a trailing slash. Vite copies the SPA fallback and security headers from `web/public`. The static build needs no credentials or API URL. [Netlify monorepos](https://docs.netlify.com/build/configure-builds/monorepos/)
2. Create **Render Postgres** (PostgreSQL 17) and copy its internal database URL. Create the API in the same Render region. The migration runner enables the `vector` extension. If the application role lacks permission, ask a database administrator to run `CREATE EXTENSION IF NOT EXISTS vector;` in that database and rerun the migration. [Render Postgres connections](https://render.com/docs/postgresql-creating-connecting) · [Supported extensions](https://render.com/docs/postgresql-extensions)
3. In Render, create a **Web Service** from this repository with the **Docker** runtime, the repository root as build context and `./Dockerfile`. Choose an instance that supports a pre-deploy command and shell access. In the service environment, set `DATABASE_URL` to the internal connection string and `CORS_ORIGINS` to the Netlify origin. Set `TRUST_PROXY=1` for Render's proxy and configure optional integration credentials through Render's environment settings. The image sets `NODE_ENV=production` and honors Render's `PORT`. [Docker on Render](https://render.com/docs/docker)
4. Set the pre-deploy command to `node dist/src/migrate.js` and the health check path to `/health`. Keep the image's default start command and deploy. Check that `curl -fsS https://YOUR-SERVICE.onrender.com/health` returns `{"status":"ok"}`. The migration command is repeatable and uses a database lock to serialize concurrent releases. [Render deploys](https://render.com/docs/deploys)
5. Create the first project from a private shell on the deployed instance with `node dist/src/create-project.js "Payments" OWNER/REPO`. Supply the repository whose changes should be investigated. The command returns the project ID and the plaintext key once. To capture it directly into a private file on your workstation, use Render's SSH destination as shown below. Import the result into your secret manager, then remove the temporary file. Run key creation interactively, keeping it out of build, deploy and CI logs. [Render shell access](https://render.com/docs/ssh)
6. Configure your service's SDK with the Render HTTPS URL as `endpoint` and the project key as `apiKey`. The payments demo reads `INCIDENT_COPILOT_ENDPOINT` and `INCIDENT_COPILOT_KEY`. On Netlify, open **Connect a project** and enter the same endpoint and project key. Trigger an event and confirm that it appears on the next dashboard poll. Keep the database URL and provider tokens on the server.

```sh
# Run in your local shell after setting RENDER_SSH_DESTINATION from Render's Connect menu.
(umask 077
 credentials_file=$(mktemp)
 if ssh -T "$RENDER_SSH_DESTINATION" 'cd /app && node dist/src/create-project.js "Payments" OWNER/REPO' > "$credentials_file"; then
   printf 'Import the project credentials from %s into your secret manager.\n' "$credentials_file"
 else
   rm -f "$credentials_file"
   exit 1
 fi)
```

Provider pricing and free-tier limits change. Check Render and Netlify's current plans for database capacity, worker uptime, build limits, pre-deploy commands and shell access.

### Runtime settings

| Name | Required | Default | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | Yes for production validation | `production` in the image | Validates deployment settings before opening a connection or listening. |
| `DATABASE_URL` | Yes | Unset | PostgreSQL connection string beginning with `postgres://` or `postgresql://`. |
| `PORT` | No | `3000` | API and container health-check port, from 1 to 65535. |
| `CORS_ORIGINS` | Yes in production | Unset | Comma-separated, exact HTTP(S) browser origins, including non-default ports. Paths, trailing slashes and wildcards are rejected in production. |
| `TRUST_PROXY` | Yes in production | `0` in development and direct Compose deployments | Trusted proxy hops, from 0 to 5. Set 1 on Render. |
| `RATE_LIMIT_IP_PER_MIN` | No | `1200` | Requests per client IP per minute across protected routes. Must be positive in production. |
| `AUTH_FAIL_PER_MIN` | No | `20` | Failed authentication attempts per client IP per minute. |
| `API_PER_MIN_PER_PROJECT` | No | `300` | Authenticated requests per project per minute outside event ingestion. |
| `EVENTS_PER_MIN_PER_PROJECT` | No | `600` | Event requests per project per minute. Must be positive in production. |
| `EVENTS_PER_DAY_PER_PROJECT` | No | `50000` | Valid event admissions per project per UTC day, shared across instances. |
| `EVENTS_RETAINED_PER_INCIDENT` | No | `50` | Number of event samples to retain for a new incident, minimum 1. |
| `RATE_LIMIT_MAX_KEYS` | No | `10000` | Maximum tracked identities in each in-memory limiter, minimum 1. |
| `GITHUB_TOKEN` | No | Unset | Fine-grained token with read access to repository contents. Enables the background analysis worker. |
| `LLM_PROVIDER` | No | `anthropic` | Select `anthropic` or `groq` for model ranking and live evaluations. |
| `GROQ_API_KEY` | No | Unset | Groq credential used when `LLM_PROVIDER=groq`. |
| `LLM_API_KEY` | No | Unset | Anthropic key for optional model review of the deterministic shortlist. |
| `EMBEDDING_PROVIDER` | No | `local` | Offline signed token hashing or `http` for an OpenAI-compatible embedding service. |
| `EMBEDDING_BASE_URL` | With `http` | Unset | Service base URL including its API version path. The client appends `/embeddings`. Use HTTPS for a hosted service. |
| `EMBEDDING_MODEL` | With `http` | `local-hash-v1` for local | External model identifier. Choose a model that supports 1536 output dimensions, which are fixed in the schema and client. |
| `EMBEDDING_API_KEY` | With `http` | Unset | Server-side bearer credential for the embeddings service. |
| `SIMILAR_K` | No | `3` | Maximum number of matches in incident detail. Use a positive integer. |
| `SIMILAR_MIN_SIMILARITY` | No | `0.75` | Minimum semantic cosine similarity in (0, 1]. Invalid values for either search setting use its default. |
| `PM_DAILY_LIMIT` | No | `20` | Successful model-written drafts per project per UTC day. Use zero for template-only generation. |
| `GITHUB_ISSUES_TOKEN` | No | unset | Fine-grained token for confirmed follow-up issues. Store as a backend secret. |
| `ANALYSIS_DAILY_LLM_LIMIT` | No | `100` | Maximum successfully model-ranked incidents per project per UTC day. Zero disables new paid reviews. |
| `ANALYSIS_POLL_MS` | No | `5000` | Worker polling interval in milliseconds. Zero disables polling. |
| `ANALYSIS_LOOKBACK_DAYS` | No | `7` | Commit search window before the first occurrence. |
| `ANALYSIS_MAX_COMMITS` | No | `30` | Maximum candidate commits to fetch, up to 100. |
| `ANALYSIS_TOP_N` | No | `5` | Maximum deterministic suspects to store. |
| `LLM_MODEL` | No | Provider default | Anthropic uses `claude-sonnet-5-5`. Groq uses `llama-3.3-70b-versatile`. Override with a model available to your account. |
| `LLM_TIMEOUT_MS` | No | `30000` | Deadline for each model request in milliseconds. |
| `LLM_MAX_TOKENS` | No | `1500` | Maximum output tokens per response. |
| `LLM_MAX_SUSPECTS` | No | `5` | Maximum candidates in a model review. |
| `LLM_MAX_PROMPT_CHARS` | No | `24000` | Model input character budget. |
| `LLM_DETERMINISTIC_WEIGHT` | No | `0.4` | Deterministic weight in the blended score, from 0 to 1. |

The daily cap counts incidents that completed a paid ranking. Concurrent workers serialize paid reviews within each project. Replaying a cached prompt makes no model call and consumes no new slot. At the limit, the detail response reports `llmStatus: "skipped"` and `llmError: "daily_limit"` and retains the deterministic suspects. Failed requests and the existing response-repair retry can still incur provider charges. Use the provider's own spending controls for a monetary ceiling.

### Running the production stack with Compose

Create a private, gitignored `.env.production` containing `POSTGRES_PASSWORD`, `DATABASE_URL` and `CORS_ORIGINS` from the table. Generate a URL-safe database password in a secret manager and use it in both database settings. The Compose database host is `db`, port `5432`, user `incident` and database `incident_copilot`. For example, the connection-string format is `postgres://incident:<url-safe-password>@db:5432/incident_copilot`. Add optional server settings there. Protect the file with `chmod 600 .env.production`.

```sh
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build --wait
curl -fsS http://127.0.0.1:3000/health

# Run the same image's migration command independently.
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm migrate

# Capture this command's one-time output privately when creating a project.
docker compose --env-file .env.production -f docker-compose.prod.yml exec -T backend \
  node dist/src/create-project.js "Payments" OWNER/REPO
```

Compose keeps the database on its internal network, persists data in a named volume, waits for database health and successful migration, and binds the API to loopback. For a remote self-hosted installation, terminate HTTPS at a reverse proxy pointing to that listener.

| Additional setting | Required | Default | Scope and purpose |
| --- | --- | --- | --- |
| `POSTGRES_PASSWORD` | Yes for bundled Compose database | Unset | Sets the initial database role password on a new volume. |
| `INCIDENT_ENV_FILE` | No | `.env.production` | Backend runtime env file. When using a custom path, export this value and pass the same path to Compose's `--env-file`. |
| `INCIDENT_IMAGE` | No | `incident-copilot:production` | Local Compose image name and tag. |
| `NODE_VERSION` | Set on Netlify | Set to `22` | Build-time Node major for the dashboard. |
| `INCIDENT_COPILOT_ENDPOINT`, `INCIDENT_COPILOT_KEY` | Yes for the demo | Unset | Deployed API base URL and project bearer key used by the demo SDK. |
| `RELEASE` | No | Current Git SHA if available | Demo application's deployed revision. |
| `DEMO_PORT`, `DEMO_BUG`, `DEMO_URL` | No | `3001`, healthy, local demo URL | Demo listener, failure mode and trigger target. |
| `EVAL_PRICE_IN_PER_MTOK`, `EVAL_PRICE_OUT_PER_MTOK` | No | Unset | Offline evaluation report inputs for optional per-million-token cost estimates. |

## Postmortems

Open a resolved incident in the dashboard and select **Generate draft**. A background worker builds the timeline from recorded events, suspect rankings and the resolution. Older incidents can lack a resolution timestamp. The timeline omits that entry when the time is unknown. The configured model writes the summary, impact, root cause, contributing factors and action items from those facts. The worker redacts credentials and replaces unverified commit references.

When the model is unavailable, returns invalid prose twice, or reaches the project's `PM_DAILY_LIMIT`, the worker saves a deterministic template. The default allowance is 20 model-written drafts per UTC day. Unchanged, unedited model drafts can be reused. Templates and cache hits use no slots.

Edit the prose and select **Save draft**. Saves carry the version you opened. If another editor has saved a change, your text stays visible until you reload. The timeline is read-only. Regenerating a saved edit asks for confirmation. **Download Markdown** exports the saved version using your existing project authentication.

Review the draft before sharing. **Create GitHub issue** names the project's repository and asks for confirmation. The issue will be visible to everyone who can see this repository. Only that explicit action posts to GitHub. The saved link identifies the follow-up on later visits. For this feature, create a fine-grained personal access token limited to the target repository, grant **Issues: Read and write**, and set `GITHUB_ISSUES_TOKEN` in the backend environment. The analysis token can keep read-only access.

**Key rotation.** Each project has one active key hash. To retain incident history, generate a replacement with the service's `createKey()` helper and use `hashKey()` to update that project's `projects.api_key_hash` in a parameterized transaction. Coordinate the cutover with every SDK producer and dashboard tab because the old key stops authenticating as soon as the transaction commits. Store and distribute the replacement through your secret manager. For GitHub, model-ranking and HTTP embedding credentials, set the replacement on the Render service, redeploy, verify analysis, and revoke the old provider credential.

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

## Rate limiting and abuse protection

Each process keeps separate token buckets for client IP traffic, failed authentication, authenticated API requests and incoming events. A bucket starts full and refills continuously over one minute. A quota of 0 disables that limit where production validation permits it. Invalid numeric settings fall back to the defaults in the runtime settings table. Production requires a valid explicit proxy hop count.

Use `TRUST_PROXY=0` on direct connections and `TRUST_PROXY=1` behind Render's proxy. Match the hop count to the actual ingress path and restrict direct access when trusting a proxy. Express determines the client address. IPv4-mapped addresses share their IPv4 bucket, and IPv6 addresses share a /64 bucket. A bad client on a shared NAT can exhaust the failed-authentication allowance for everyone on that public IP. The lockout uses a one-minute refill window: once a token refills, authentication can proceed. Locked requests skip the project-key lookup. Health checks and CORS preflights remain available.

Per-minute budgets apply per process, so multiple instances multiply the effective allowance and restarting a process refills its buckets. Each limiter bounds its memory by evicting refilled buckets first and then the least recently used identity. Rejections use HTTP 429, a numeric `Retry-After` header, and JSON such as `{"error":"rate_limited","scope":"project","retryAfterSeconds":10}`. Allowed browser origins can read the header. The scope identifies the IP flood, auth lockout, project or daily limit.

PostgreSQL enforces the daily cap across all instances. Each valid event reserves one slot atomically before ingestion, including a repeated event that will replace a sample. A subsequent ingestion failure still consumes that reservation. A daily rejection returns the seconds until the next UTC midnight.

For each new incident, the first samples are inserted normally. After the retention threshold, each accepted event updates the newest sample with the current release, environment, message and stack. The earliest samples survive alongside the latest one. Incident counts and timestamps continue updating and a recurrence after resolution opens a new incident. Existing samples are preserved on upgrade or when the retention setting is lowered.

The SDK pauses new sends on a 429 and counts captures during the pause in `droppedThrottled`. A missing or invalid retry interval defaults to 60 seconds and the maximum pause is 300 seconds. The dashboard keeps the last successful view and reports the scheduled retry. Its poller waits for the larger of its backoff and the server's hint, capped at two minutes.

## Incident memory

Open an incident to see similar incidents from the same project. An exact fingerprint match appears first with **Seen before**. A resolved match identifies a recurrence even if the embedding service fails or the worker has yet to run. Other matches come from pgvector cosine search over the same embedding model. Coordinates from different models represent different features, so comparing them would give misleading scores.

The embedding input contains the error type, the message with numeric IDs and UUIDs normalized, and up to five application function and file names from the latest stack. It excludes line numbers, columns, dependencies and Node internals. Recognized credentials are redacted before embedding. The text is capped at 2,000 characters. The default local model uses signed token and adjacent-token-pair hashes and runs offline. An optional HTTP provider receives this redacted text. Anthropic's API does not provide embeddings. To use HTTP embeddings, configure a separate OpenAI-compatible service and review its current pricing and data terms. The ranking budget covers ranking calls only.

Run `npm run build && npm run migrate` before starting the updated backend. The HNSW index requires pgvector 0.5.0 or later. Existing incidents start pending and the worker backfills them while polling is enabled. Reanalysis queues embedding again and reuses an existing vector when the input hash and model match. After changing embedding models, reanalyze incidents that should participate in searches under the new model.

Resolve with an empty POST as before, or send JSON such as `{"note":"Restored the previous connection pool limit","fixCommitSha":"ad3b9e1"}` to `POST /incidents/:id/resolve`. The server redacts the note (up to 1,000 characters), lowercases the hexadecimal SHA (7–40 characters), and records the resolution time. The dashboard supports both optional fields.

When model ranking runs, up to three resolved matches with a note or fix SHA can supply context. Their titles and notes are untrusted user-provided data, escaped and bounded to 3,000 characters in total. Candidate diffs take priority when prompt space is limited. Only commits from the current shortlist can become suspects. A change to the rendered history changes the prompt cache key.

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

The backend sends the redacted incident prompt and shortlisted GitHub diffs to the selected provider. Anthropic is the default and uses `LLM_API_KEY`.

To use Groq, put the following settings in your private `.env` or hosting secret settings, supply a fresh Groq key, and restart the backend. Leave `LLM_MODEL` blank to use the Groq default, or choose a Groq chat model with JSON object mode. Keep `GITHUB_TOKEN` configured so the worker can collect suspect commits. The tracked `.env.example` is a template. [Groq API keys](https://console.groq.com/keys) · [Groq model documentation](https://console.groq.com/docs/model/llama-3.3-70b-versatile)

```dotenv
LLM_PROVIDER=groq
GROQ_API_KEY=
LLM_MODEL=
```

Reviews run only when there is a key for the selected provider and a suspect shortlist. The existing daily limit also applies to Groq.

| Setting | Default | Purpose |
| --- | --- | --- |
| `LLM_PROVIDER` | `anthropic` | Model provider, either `anthropic` or `groq`. |
| `LLM_API_KEY` | Unset | Anthropic API key |
| `GROQ_API_KEY` | Unset | Groq API key |
| `LLM_MODEL` | Provider default | Optional model override for the selected provider. |
| `LLM_DETERMINISTIC_WEIGHT` | `0.4` | Share of the final score assigned to deterministic evidence (0–1) |
| `LLM_TIMEOUT_MS` | `30000` | Timeout in milliseconds per request |
| `LLM_MAX_TOKENS` | `1500` | Maximum response tokens |
| `LLM_MAX_SUSPECTS` | `5` | Number of deterministic suspects eligible for review |
| `LLM_MAX_PROMPT_CHARS` | `24000` | Character limit for the initial system and user prompt combined |

Reanalysis immediately restores deterministic ordering while the worker refreshes the evidence. A worker renews its database claim every 20 seconds. If it stops renewing, another worker can reclaim the job after one minute. Only the current owner can write the outcome. A takeover can repeat an external API call if the original worker stopped after sending it. When upgrading from an earlier version, drain old worker processes before applying the lease migration.

The prompt prioritizes matching files, truncates long patches, and drops lower-ranked candidates when necessary to fit the budget. Incident and repository text is placed inside escaped `<untrusted>` blocks. Recognized credential formats, including project API keys, are redacted in new event and suspect text before storage and again when preparing model prompts. The migration does not rewrite historical events. Model output is schema-validated, and unknown commit IDs and citations to files omitted from the prompt are discarded. Numbered citations must point to visible new-file lines in the supplied diff, including context and added lines. An invalid structured reply gets one retry. Only normalized, validated results are cached and stored. On failure, the deterministic shortlist remains available and the API returns a short error code.

Groq cache entries and evaluation recordings are scoped to the Groq model. If a rerun produces the same prompt for that configuration, the worker reuses the cached result and reapplies it to the new shortlist. Incident detail includes `llmStatus`, `llmError`, `llmSummary`, `llmRootCause`, and `rankedAt`. Each suspect includes `deterministicScore` (the existing `score`), `llmConfidence`, `finalScore`, `llmReasoning`, and `citations`. With the default deterministic weight of 0.4, the final score is `0.4 × deterministic score + 0.6 × model confidence`, rounded to four decimals. Unmentioned commits receive zero model confidence. Equal final scores are ordered by higher deterministic score, then by newer commit time.

## Dashboard

The Incident World dashboard maps each connected project to a hexagonal island. Towers represent incidents. Height grows with event count. Open incidents with at least 200 events appear critical. Selecting a tower shows its ranked suspect commits as satellites and opens their evidence in the detail panel.

1. Follow **Run locally** to create a project and obtain its key. Set `CORS_ORIGINS=http://localhost:5173` in the backend's `.env` and restart the API.
2. Run `npm run dev --workspace incident-copilot-web` from the repository root. Open `http://localhost:5173`.
3. Enter a project label, the API endpoint (usually `http://localhost:3000`), and the project key. Use **Manage projects** to add or disconnect a project.
4. Run the [payments demo](#demo-app) against the same project. A new incident appears on the next poll. Open its detail panel to inspect analysis, resolve it, or request another analysis.

Drag to orbit, scroll or pinch to zoom, and click a tower to inspect it. The status chips filter both views and their totals. In **List**, use Tab and Enter or Space to select an incident. Escape closes the detail panel. List view works without WebGL. The world honors the system's reduced-motion preference.

The dashboard supports six connections and loads up to 200 incidents per project. Each island shows up to 60 towers, prioritizing open incidents, then investigating and resolved incidents. The list includes all loaded incidents. Polling runs every 15 seconds, pauses in hidden tabs, and backs off to two minutes after repeated failures.

**Browser security.** Use the dashboard in a trusted developer browser. Project keys are held in that tab's sessionStorage and sent in the Authorization header to the endpoint you enter. Disconnecting a project removes its stored key. Use HTTPS for remote services. `CORS_ORIGINS` accepts comma-separated exact origins, including scheme and port. An empty setting disables cross-origin access. Wildcards are ignored. CORS controls browser access and the API authenticates each incident request.

To verify the dashboard locally, run `npm run typecheck && npm test && npm run build` inside `web/`. The scene tests use an injected renderer. Actual WebGL rendering requires a browser check.

## SDK

`incident-copilot-sdk` is a plain JavaScript ESM package for Node 18 and later. From this checkout, `npm ci` links the SDK for the demo. To install it in another application, create a tarball from the repository root, then install that tarball in the application's directory.

```sh
npm pack --workspace incident-copilot-sdk --pack-destination /tmp
# In the consuming application
npm install /tmp/incident-copilot-sdk-0.1.0.tgz
```

Initialize once at startup. Put the SDK middleware after the Express routes and before the application's final error handler.

```js
import { init, captureException, expressErrorHandler } from 'incident-copilot-sdk';

init({
  apiKey: process.env.INCIDENT_COPILOT_KEY,
  endpoint: process.env.INCIDENT_COPILOT_ENDPOINT,
  release: process.env.RELEASE,
  environment: process.env.NODE_ENV,
});

// In a catch block for an error handled by your application
await captureException(new Error('Payment provider timed out'), { environment: 'staging' });

// After app.get(...), app.post(...), etc.
app.use(expressErrorHandler());
```

| Option | Default | Purpose |
| --- | --- | --- |
| `apiKey` | Required | Project bearer key returned by `npm run project:create`. |
| `endpoint` | Required | Backend base URL, for example `http://127.0.0.1:3000`. The SDK appends `/events`. |
| `release` | Omitted | Deployed Git SHA, branch, or tag. |
| `environment` | Omitted | Deployment environment. Per-event metadata can override this and the release. |
| `timeoutMs` | 3000 | Deadline per send in milliseconds. |
| `dedupeWindowMs` | 60000 | Suppress an accepted stack's first five lines for this many milliseconds. Zero disables deduplication. |
| `maxEventsPerMinute` | 30 | Maximum accepted send attempts per rolling minute. |
| `maxQueue` | 100 | Maximum simultaneous pending sends. New events over the limit are dropped. |
| `fetch`, `process`, `exit` | Node globals | Injectable transport, process emitter, and fatal-exit callback. |

Delivery is best effort. `captureException` always resolves, including on timeout or rejection by the API. Each accepted event gets one attempt. The SDK redacts recognized credentials before transport and caps fields at the API limits. `getStats()` returns counts of successful sends, failures, and drops due to deduplication, local rate limiting, server throttling, or queue capacity.

An uncaught exception starts capture, waits up to two seconds for pending sends, and calls `exit(1)`. The unhandled-rejection listener reports the reason and makes no exit call. Node's default `throw` mode escalates a rejection when no rejection listener exists, so installing this listener affects that default. Applications using `--unhandled-rejections=strict` can also enter the fatal exception path.

For graceful shutdown, stop accepting application requests, `await flush()`, then call `close()`. A flush deadline limits the wait and outstanding sends keep their own delivery deadlines. Closing detaches the SDK listeners and cancels pending sends. Reinitialization replaces the configuration, cancels previous sends, and starts fresh counters.

## Demo app

The payments demo listens on port 3001 by default. Start the backend and create a project with the setup commands above. Supply the resulting key through `INCIDENT_COPILOT_KEY` and set `INCIDENT_COPILOT_ENDPOINT=http://127.0.0.1:3000` in the demo process environment. Optional variables are `DEMO_PORT`, `RELEASE`, and `NODE_ENV`. A Git checkout supplies its current HEAD as the release when `RELEASE` is unset.

| `DEMO_BUG` | Route | Expected result |
| --- | --- | --- |
| Unset | `GET /health` or `GET /orders/1` | HTTP 200, health or order JSON |
| `null-deref` | `GET /orders/1` | HTTP 500, `getOrder` reads an absent customer's name |
| `bad-json` | `GET /orders/1` | HTTP 500, `readPaymentConfig` parses malformed JSON |
| `not-a-function` | `GET /orders/1` | HTTP 500, `authorizePayment` calls an undefined gateway method |
| `async-reject` | `POST /refunds/1` | HTTP 202, then an unhandled provider rejection from `submitRefund` |

For a healthy run, execute `npm start --workspace incident-copilot-payments-demo`. To trigger a bug, set the same mode in the server and trigger terminals. For example, run these commands in separate terminals:

```sh
DEMO_BUG=null-deref npm start --workspace incident-copilot-payments-demo
DEMO_BUG=null-deref npm run trigger --workspace incident-copilot-payments-demo -- 3
```

Restart the demo with the desired mode from the table. The trigger sends three requests by default, accepts a positive count, and uses `DEMO_URL` or the local demo port. Repeated hits within the default deduplication window usually produce one stored event.

To investigate against a real repository, create the Incident Copilot project with its GitHub `owner/repository`. Commit and push the buggy change, deploy that revision with `RELEASE` set to its full SHA, and hit the corresponding route. Use your project bearer key to list `GET /incidents` and inspect `GET /incidents/:id` as analysis progresses. GitHub analysis needs the backend's `GITHUB_TOKEN`. The demo's `src/*.js` stack paths match repository paths such as `demo/src/orders.js`.

## Verify

Run `npm test` to compile and test the service. With `DATABASE_URL` configured and the migration applied, it also exercises the Express API against PostgreSQL. GitHub Actions runs both sets of checks.

## Evaluation

### Memory retrieval benchmark

After `npm run build`, run `npm run eval:memory:ci` for the offline regression gates. CI uploads `eval/memory-report.md` and `eval/memory-report.json` alongside the culprit-ranking reports. To inspect the threshold sweep locally:

```sh
npm run eval:memory -- --set=dev --embedder=local --sweep
npm run eval:memory -- --set=heldout --embedder=local --out=eval/memory-report.md
```

The dev corpus contains 12 replicated root causes and 8 singleton distractors. The blind held-out corpus has 8 separate root causes. Three dev queries paraphrase a known cause with little shared vocabulary. Every query searches only its fixture's history. Recall@3 counts related queries with a correct match in the three returned results. MRR gives reciprocal credit for its position. For novel queries, any returned result is a false positive.

| Offline local-hash-v1 at 0.75 | Related | Novel | Recall@3 | MRR | False-positive rate |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dev | 12 | 6 | 0.7500 | 0.7500 | 0.0000 |
| Held-out | 8 | 6 | 0.6250 | 0.6250 | 0.0000 |

Only dev queries were used to select 0.75 from the 0.50–0.90 sweep. The highest-recall threshold with at most 15% false positives wins, with ties going to the higher threshold. Both provider defaults were frozen before the held-out run. CI checks recall and MRR floors of 0.70 on dev and 0.57 on held-out, plus a 0.05 false-positive ceiling on each. These synthetic results measure local token overlap. HTTP retrieval quality and live model performance have not been measured.

For a separate external benchmark, set the three HTTP embedding variables in your private server environment. `--embedder=live` calls that service. `--embedder=record` also saves a content hash, model and six-decimal vector in `eval/recordings-embed/`. `--embedder=replay` uses those recordings with the same `EMBEDDING_MODEL` and needs no key. Missing recordings produce `replay_miss`.

### Culprit ranking benchmark

Build once with `npm run build`, then run `npm run eval:ci` for an offline benchmark. No database or provider credentials are required. CI uploads `eval/report.md` and `eval/report.json` together as the `deterministic-evaluation` artifact.

The 15 seeded, synthetic incidents in `eval/scenarios` each include a V8 stack trace and a window of competing commits with unified diffs. Twelve name a known culprit. The remaining three represent an outage, bad input, and a culprit outside the window. The fixture tests run the production scorer to verify each label. An easy case ranks the culprit first. A hard case ranks it lower or omits it from the shortlist.

On the initial fixtures the offline ranker finds 9 of 12 culprits at rank one and 10 of 12 in the top three, with mean reciprocal rank 0.7917. CI requires a top-three rate of 0.78. The three unanswerable cases contribute to the abstention rate only, using a top score below 0.5. Empty shortlists have a top score of zero. Difficulty labels are defined by this scorer, so the easy subset alone cannot establish generalization.

### Run a model comparison

The commands below use a key already supplied through the environment or a local `.env` file. Live and record runs send the fixture prompts to the selected provider and may incur charges.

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
