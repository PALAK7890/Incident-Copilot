import { once } from 'node:events';

export async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    base: 'http://127.0.0.1:' + server.address().port,
    stop: () => new Promise((resolve, reject) => {
      server.close(err => err ? reject(err) : resolve());
      server.closeIdleConnections?.();
    }),
  };
}
