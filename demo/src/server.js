import { close, flush } from 'incident-copilot-sdk';
import { createApp } from './app.js';

const port = Number(process.env.DEMO_PORT ?? 3001);
const server = createApp().listen(port, () => console.log('Payments demo listening on port ' + port));

function stop() {
  server.close(async () => {
    await flush();
    close();
  });
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
