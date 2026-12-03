const count = Number(process.argv[2] ?? 3);
if (!Number.isSafeInteger(count) || count < 1) throw new Error('Expected a positive request count');
const base = process.env.DEMO_URL ?? 'http://127.0.0.1:' + (process.env.DEMO_PORT ?? 3001);
const refund = process.env.DEMO_BUG === 'async-reject';
const path = refund ? '/refunds/1' : '/orders/1';
const method = refund ? 'POST' : 'GET';

for (let i = 1; i <= count; i++) {
  const response = await fetch(new URL(path, base), { method, redirect: 'error', signal: AbortSignal.timeout(5000) });
  const body = await response.json();
  const error = ['TypeError', 'SyntaxError', 'Error'].includes(body.error) ? ' ' + body.error : '';
  console.log(i + '/' + count + ' ' + method + ' ' + path + ' → HTTP ' + response.status + error);
}
if (refund) console.log('Refunds are acknowledged before the asynchronous failure is reported.');
