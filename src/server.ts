import { analysisConfig } from './analysis/config.js';
import { startWorker } from './analysis/worker.js';
import { createLlmClient } from './llm/client.js';
import { GitHubClient } from './github/client.js';
import { createApp } from './app.js';
import { connect } from './db.js';

const config = analysisConfig();
const token = process.env.GITHUB_TOKEN?.trim();
const apiKey = process.env.LLM_API_KEY?.trim();
const llm = apiKey ? createLlmClient({ apiKey, ...config.llm }) : null;
const pool = connect();
await pool.query('SELECT 1');

const stopWorker = token
  ? startWorker({ db: pool, github: new GitHubClient({ token }), config, llm })
  : undefined;
if (!token && config.pollMs !== 0) console.log('Incident analysis disabled because GITHUB_TOKEN is unset');

const port = Number(process.env.PORT ?? 3000);
const server = createApp(pool).listen(port, () => {
  console.log(`Incident Copilot listening on port ${port}`);
});

pool.on('error', (error) => console.error('Idle database connection failed', error.name));

function shutdown() {
  const workerStopped = stopWorker?.();
  server.close(() => void Promise.resolve(workerStopped).then(() => pool.end()));
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
