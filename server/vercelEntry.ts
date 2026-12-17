import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiApp } from './app.ts';

const app = createApiApp();

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const url = req.url || '/';
  if (
    process.env.VERCEL &&
    (url === '/api' ||
      url.startsWith('/api?') ||
      url === '/api/index' ||
      url.startsWith('/api/index?'))
  ) {
    const raw = req.headers['x-now-route-matches'];
    const header = Array.isArray(raw) ? raw[0] : raw;
    if (header) {
      const subPath = new URLSearchParams(header).get('1');
      if (subPath && !subPath.includes('..')) {
        const qIdx = url.indexOf('?');
        const query = qIdx >= 0 ? url.slice(qIdx) : '';
        req.url = `/api/${subPath.replace(/^\/+/, '')}${query}`;
      }
    }
  }
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
