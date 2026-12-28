# Incident Copilot

Incident Copilot helps an on-call engineer answer three questions about a Node.js error: what changed, what evidence links that change to the stack, and whether the team has resolved a similar incident before. The dashboard groups repeated events, shows suspect commits with diff evidence, and keeps the resolution alongside an editable postmortem.

## Quickstart

Node.js 22 is required for this quickstart. Use 22.22.2 or a later 22.x release and Docker Compose. Run these commands from the repository root:

```sh
[ -f .env ] || cp .env.example .env
docker compose up -d --wait db
npm ci
npm run build
npm run migrate
npm run seed:demo -- --project-name "Local demo"
CORS_ORIGINS=http://localhost:5173 npm start
```

The seed prints a project ID and bearer key once when it creates the project. Save the key privately. In a second terminal, run `npm run dev --workspace incident-copilot-web`. Open `http://localhost:5173`, choose **Connect a project**, and enter a label, `http://localhost:3000`, and the project key. The 14 seeded incidents are fake. They work with the default local embedder and require no provider credentials.

For real events, configure the sender's `INCIDENT_COPILOT_KEY` with its project key and `INCIDENT_COPILOT_ENDPOINT` with the API origin. The Node SDK is linked by the npm workspace install. To use it in another application, run `npm pack --workspace incident-copilot-sdk` and install the resulting tarball there.

```js
import { init, captureException } from 'incident-copilot-sdk';

init({
  apiKey: process.env.INCIDENT_COPILOT_KEY,
  endpoint: process.env.INCIDENT_COPILOT_ENDPOINT,
  release: process.env.RELEASE,
});
await captureException(new Error('Example checkout failure'));
```

To investigate a GitHub repository, create a separate project with `npm run project:create -- "Checkout" OWNER/REPO`. Configure the backend's `GITHUB_TOKEN` for read access to its contents. A release SHA sent by the SDK scopes the commit search. [SDK](sdk/) · [Payments demo](demo/)

## Architecture

```mermaid
flowchart LR
  sdk[Node SDK or payments demo] -->|error event| api[Express API]
  dashboard[React dashboard] -->|project bearer key| api
  api --> db[(PostgreSQL + pgvector)]
  workers[Workers: analysis, LLM ranking, embedding, postmortem, retention] <--> db
  workers -->|commit history and diffs| github[GitHub]
  workers -->|optional prose and reasoning| llm[LLM provider]
  workers -->|optional vectors| embeddings[Embedding provider]
  api -->|confirmed follow-up issue| github
```

## How it works

1. **Ingest and group.** The API fingerprints the error type, normalized message and application stack frames. A transaction updates the event count and keeps a bounded set of samples. A new occurrence after resolution opens a new incident.
2. **Find candidate changes.** The analysis worker fetches recent commits from the project's GitHub repository. Deterministic scoring compares in-app frame paths and line numbers with changed files and diff hunks. When slots remain, changes to dependency manifests and configuration files can enter the shortlist. The dashboard shows the filenames that earned each nomination. Inspect the evidence in the incident detail view.
3. **Review the shortlist.** When an LLM is configured, Anthropic or Groq reviews candidate diffs. The backend validates its structured confidence, explanation and citations, then blends confidence with the deterministic score. Without a model review, the original ranking remains available.
4. **Look for previous fixes.** An embedding worker stores a local token-hash vector or requests a vector from the configured HTTP provider. Project-scoped retrieval combines exact fingerprint matches with cosine similarity. Previous resolution notes and fix SHAs give the engineer context for reviewing a recurrence.
5. **Resolve and document.** Record a resolution note and optional fix SHA. For a resolved incident, **Generate draft** builds a timeline from the database and uses model prose when available. A template covers offline operation, invalid replies and exhausted daily allowances. Edits use a version check to protect changes made in another tab.
6. **Share a reviewed draft.** Download the saved Markdown, or confirm **Create GitHub issue** for the named repository. The issue is visible to everyone who can see that repository. Give a separate fine-grained token access to that repository with **Issues: Read and write** and set it as `GITHUB_ISSUES_TOKEN`. Review drafts before sharing.
7. **Prune old samples.** The retention worker periodically collapses old resolved incidents to one event sample and expires old daily ingestion counters. Incident history stays available for retrieval.

## Security model

Each project authenticates with a bearer key. The database stores its SHA-256 hash, and the API scopes incident access to the authenticated project. The SDK and backend redact recognized credential patterns from event data. Prompts place incident text and repository content inside escaped `<untrusted>` blocks. The backend validates model output before storing it.

Exact origins in `CORS_ORIGINS` can call the API from browsers. The dashboard keeps project keys in the tab's `sessionStorage` and sends them to the API endpoint entered for that connection. Use HTTPS for hosted endpoints. Keep provider and GitHub credentials in the private backend environment. Per-IP limits protect authentication and traffic. Per-project limits protect the API and event ingestion. Daily ingestion quotas are shared through PostgreSQL.

## Tenant isolation

The API takes the project ID from the authenticated key. Event grouping and retention of incoming samples, incident lists and details, resolution, analysis requests, similar-incident searches, postmortem reads and writes, exports and issue creation all use that project scope. A foreign incident ID returns 404. The demo seeder targets one selected project.

Worker leases and scheduled retention intentionally span projects. Analysis, ranking, embedding and draft workers use the claimed incident ID and lease to publish results. Child records such as suspects inherit the incident's ownership. Retrieval and daily budgets use the incident's project.

## Cost controls

Set `ANALYSIS_DAILY_LLM_LIMIT` for successful paid incident rankings and `PM_DAILY_LIMIT` for successful model drafts per project per UTC day. Zero disables new model calls for that stage. Reusing a cached review consumes no new slot. Invalid replies can trigger one retry, and providers may bill failed or retried requests. Set a monthly spending limit or budget alert with the provider. Use the local embedder to run retrieval without an embedding API bill.

## Operations

**Retention.** A PostgreSQL advisory lock serializes retention passes. With polling enabled, a pass is scheduled at most once per six hours. After a resolved incident exceeds `RETENTION_DAYS`, the pass keeps the newest event by creation time and ID. It preserves incident counts, embeddings, suspects, notes, fix SHAs and postmortems. Open and investigating incidents keep their retained samples. Daily usage rows older than 35 days expire. Setting `RETENTION_DAYS=0` disables the whole pass.

**Request logs.** Read the API's stdout for one JSON line per finished request. Use the returned `X-Request-Id` to find the log entry. It includes the UTC timestamp, method, route pattern, status, elapsed milliseconds and the project ID after successful authentication. The route is `unmatched` when there is no match. Unhandled errors share the request ID and carry the error name. Set `LOG_LEVEL=silent` to suppress these logs.

**Demo database.** Seed a dedicated project by name or an existing one by ID, for example `npm run seed:demo -- --project-id YOUR_PROJECT_ID`. Each title begins with `[demo]`. Reruns skip existing fixtures. Save the key on initial project creation. The CLI requires explicit `--allow-production` when run in production.

## Limitations

- Ranking is restricted to the configured repository and commit window. Stack matches take priority. Manifest and configuration changes compete for the remaining slots. Changes outside those rules can still cause incidents that this shortlist misses.
- The local embedder measures token overlap. Different wording for the same failure can reduce recall. The benchmark uses small synthetic fixture sets, so results have wide uncertainty and do not estimate accuracy on a production service.
- Per-minute rate limits are held in process memory. Adding API replicas increases the combined per-minute allowance. The database-backed daily event quota remains per project.
- Access is granted by project key. The service has no multi-tenant user accounts or per-user roles.

## Evaluation

Run `npm run eval -- --set=all --baseline=eval/baseline.json` to compare dev and blind ranking separately on the same synthetic Git windows before and after expansion. Shortlist recall counts an answerable incident when its culprit appears anywhere among the candidates. The offline report timestamp is the newest commit time in its fixture set. Weight sweeps use dev cases only. `npm run eval:ci` enforces separate top-three and shortlist-recall floors for each set. `npm run eval:memory:ci` checks retrieval against related and novel incidents. Both work offline. Ranking rates and mean reciprocal rank use answerable incidents. A missing culprit contributes zero. Retrieval recall and MRR use related queries, while the false-positive rate uses novel queries. The README results are generated by `npm run docs:results` from committed evidence. CI runs `npm run docs:check` to detect drift.

<!-- results:start -->

**Deterministic culprit ranking on synthetic fixtures**

| Set | Group | Answerable n | Top 1 | Top 3 | MRR | Shortlist recall | Top 3 Wilson interval |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| Dev | All answerable | 15 | 66.67% | 93.33% | 0.7667 | 93.33% | 70.18%–98.81% |
| Dev | easy | 10 | 100% | 100% | 1.0000 | 100% | 72.25%–100% |
| Dev | hard | 5 | 0% | 80% | 0.3000 | 80% | 37.55%–96.38% |
| Held-out | All answerable | 8 | 50% | 87.5% | 0.6875 | 87.5% | 52.91%–97.76% |
| Held-out | easy | 2 | 100% | 100% | 1.0000 | 100% | 34.24%–100% |
| Held-out | hard | 6 | 33.33% | 83.33% | 0.5833 | 83.33% | 43.65%–96.99% |

**Local token-overlap retrieval on synthetic fixtures** (local-hash-v1)

| Set | Related n | Recall@3 | MRR | Novel n | False-positive rate | Threshold |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dev | 12 | 75% | 0.7500 | 6 | 0% | 0.75 |
| Held-out | 8 | 62.5% | 0.6250 | 6 | 0% | 0.75 |

Tracked recording files: 0 ranking, 0 embedding.

Live-model results: not measured.

HTTP embedding results: not measured.

*Small synthetic fixture sets give wide uncertainty. Retrieval recall and MRR use the related queries. The false-positive rate uses the novel queries.*

## Evaluation provenance

The ten held-out fixtures were authored independently and frozen in `947276b` before scoring. The pre-expansion baseline was recorded in `6c7b3a4`. Two later edits affected the fixtures.

- `a4b5813` changed the export-stream-headers difficulty tag from easy to hard based on its frozen baseline rank.
- `af15d68` renamed `token` to `signedHandoff` in the kiosk-handoff-signing candidate patch.

**Do not cite per-tag held-out numbers.** The difficulty label changed after scoring. Use the aggregate held-out result and disclose both edits.

<!-- results:end -->

## Deploying

The backend and workers run in one Node container with PostgreSQL 17 and pgvector. Serve the dashboard as a static site. On Render, use the repository [Dockerfile](Dockerfile), set the internal database URL, run migrations before starting the API and use `/health` as the health check. Set `TRUST_PROXY` to the number of trusted upstream proxy hops. On Netlify, build from the repository root with `npm ci && npm run build --workspace incident-copilot-web`, publish the dashboard workspace's generated `dist` directory, and add its HTTPS origin to the backend allowlist. [Netlify monorepos](https://docs.netlify.com/build/configure-builds/monorepos/) · [Render PostgreSQL extensions](https://render.com/docs/postgresql-extensions)

### Render deployment

The optional [Blueprint](render.yaml) provisions a free Docker API and a private PostgreSQL 17 database in Singapore. The database expires after 30 days and has no automated backups. Use a durable database with backups before storing production incident data. Review the frontend origin in the Blueprint before deploying a fork. Deploys are manual.

For a new deployment, run the following after building. Keep the key file private, outside the repository, and enter only the printed hash as `INITIAL_PROJECT_KEY_HASH` in Render. The migration creates the initial project only on a new database. Additional projects use the normal `project:create` command.

```sh
node --input-type=module -e "import {createKey,hashKey} from './dist/src/keys.js'; import {writeFileSync} from 'node:fs'; const key=createKey(); writeFileSync(process.env.HOME+'/.incident-copilot-key',key,{flag:'wx',mode:0o600}); console.log(hashKey(key))"
```

Once the API reports healthy, connect to its HTTPS origin from the dashboard with the saved project key. Keep the key out of URLs and frontend builds.

### Runtime settings

| Name | Required | Default | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | Yes for production validation | `production` in the image | Validates deployment settings before opening a connection or listening. |
| `INITIAL_PROJECT_KEY_HASH` | No | Unset | SHA-256 digest of the initial project key in lowercase hex. Read only when applying the first schema migration. |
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
| `RETENTION_DAYS` | No | `90` | Age since resolution before event pruning. Zero disables the retention pass. |
| `LOG_LEVEL` | No | `info` | JSON request and unhandled-error logs. Use `silent` to suppress them. |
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
| `SIMILAR_MIN_SIMILARITY` | No | `0.75` | Minimum semantic cosine similarity in (0, 1]. Production rejects invalid search settings. |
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

### Running the production stack with Compose

Use the [production Compose file](docker-compose.prod.yml) to run the API and database together. Create a private `.env.production` containing `POSTGRES_PASSWORD`, the matching `DATABASE_URL` (database host `db`), and the dashboard's `CORS_ORIGINS`. Compose waits for a healthy database and a successful migration before starting the backend. Its local listener can be placed behind an HTTPS reverse proxy.

```sh
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build --wait
curl -fsS http://127.0.0.1:3000/health
```

For local verification, use `npm test` with a migrated PostgreSQL database. Run `npm run typecheck --workspace incident-copilot-web`, `npm test --workspace incident-copilot-web`, and `npm run build --workspace incident-copilot-web` for the dashboard. [CI workflow](.github/workflows/ci.yml)
