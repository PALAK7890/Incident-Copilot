import {checkPulses,dispatchAlerts} from './monitor.js';
import { issuesWarning } from './postmortem/config.js';
import { configuredEmbedder } from './memory/embeddingClient.js';
import { providers } from './config/provider.js';
import { validateProductionConfig } from './config/production.js';
import { analysisConfig } from './analysis/config.js';
import { startWorker } from './analysis/worker.js';
import { createLlmClient } from './llm/client.js';
import { GitHubClient } from './github/client.js';
import { createApp } from './app.js';
import { connect } from './db.js';

if (process.env.NODE_ENV === 'production') {
  const { ok, errors } = validateProductionConfig(process.env);
  if (!ok) {
    for (const variable of errors) console.error('Invalid production configuration:', variable);
    process.exit(1);
  }
}

async function start() {
  const config = analysisConfig();
  const token = process.env.GITHUB_TOKEN?.trim();
  const apiKey = process.env[providers[config.llmProvider].keyEnv]?.trim();
  const llm = apiKey ? createLlmClient({ apiKey, provider: config.llmProvider, ...config.llm }) : null;
  const pool = connect();
  await pool.query('SELECT 1');

  const stopWorker = startWorker({ db: pool, github: new GitHubClient({ token: token || "" }),
    config, llm, embedder: configuredEmbedder() });
  const maintenance = config.pollMs ? setInterval(()=>{
    void checkPulses(pool).catch(()=>console.error('Heartbeat check failed'));
  },60000) : null;
  const alerts = config.pollMs && process.env.ALERT_WEBHOOK_URL ? setInterval(()=>{
    void dispatchAlerts(pool).catch(()=>console.error('Alert delivery deferred'));
  },10000) : null;

  if (!apiKey && process.env.NODE_ENV !== 'production') {
    console.warn('Model ranking is disabled because no LLM key is configured.');
  }

  const port = Number(process.env.PORT ?? 3000);
  const issuesToken = process.env.GITHUB_ISSUES_TOKEN?.trim();
  if (!issuesToken && process.env.NODE_ENV !== 'production') console.warn(issuesWarning);
  const issues = issuesToken ? new GitHubClient({token: issuesToken}) : undefined;
  const server = createApp(pool, undefined, {issues,llm}).listen(port, () => {
    console.log(`Incident Copilot listening on port ${port}`);
  });

  pool.on('error', (error) => console.error('Idle database connection failed', error.name));

  function shutdown() {
    if(maintenance)clearInterval(maintenance);
    if(alerts)clearInterval(alerts);
    const workerStopped = stopWorker?.();
    server.close(() => void Promise.resolve(workerStopped).then(() => pool.end()));
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

try {
  await start();
} catch (error) {
  if (process.env.NODE_ENV !== 'production') throw error;
  console.error('Production startup failed. Check DATABASE_URL and worker settings.');
  process.exit(1);
}
