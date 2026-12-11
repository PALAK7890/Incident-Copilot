import type { RequestHandler } from 'express';

export function cors(origins = process.env.CORS_ORIGINS ?? ''): RequestHandler {
  const allowed = new Set(origins.split(',').map(origin => origin.trim()).filter(Boolean));
  if (allowed.delete('*')) console.warn('Ignoring wildcard in CORS_ORIGINS');
  return (req, res, next) => {
    const origin = req.get('Origin');
    if (origin && allowed.has(origin)) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Access-Control-Expose-Headers', 'Retry-After, X-Request-Id');
      res.vary('Origin');
      if (req.method === 'OPTIONS') {
        const wantsRequestId = req.get('Access-Control-Request-Headers')?.split(',')
          .some(header => header.trim().toLowerCase() === 'x-request-id');
        res.vary('Access-Control-Request-Headers');
        res.set({
          'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
          'Access-Control-Allow-Headers': wantsRequestId ? 'Authorization, Content-Type, X-Request-Id' : 'Authorization, Content-Type',
          'Access-Control-Max-Age': '600',
        });
      }
    }
    if (req.method === 'OPTIONS') res.status(204).end();
    else next();
  };
}
