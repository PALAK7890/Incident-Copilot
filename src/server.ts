import { createApp } from './app.js';
import { connect } from './db.js';

const pool = connect();
await pool.query('SELECT 1');

const port = Number(process.env.PORT ?? 3000);
const server = createApp(pool).listen(port, () => {
  console.log(`Incident Copilot listening on port ${port}`);
});

pool.on('error', (error) => console.error('Idle database connection failed', error.name));

function shutdown() {
  server.close(() => void pool.end());
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
