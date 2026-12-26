import type { Deps } from './deps.js';
import { HttpError, json, makeCtx, notFound, Router } from './lib/http.js';
import { forbidden } from './lib/errors.js';
import { assertSameOrigin } from './services/guard.js';
import { publicRoutes } from './routes/public.js';
import { adminAuthRoutes } from './routes/admin-auth.js';
import { fileRoutes } from './routes/files.js';
import { communityRoutes } from './routes/community.js';
import { adminRoutes } from './routes/admin.js';

function withSecurityHeaders(res: Response, deps: Deps): Response {
  const headers = new Headers(res.headers);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  if (!headers.has('x-frame-options')) headers.set('x-frame-options', 'DENY');
  if (!headers.has('cache-control')) headers.set('cache-control', 'no-store');
  if ((headers.get('content-type') ?? '').startsWith('application/json')) {
    headers.set('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
  }
  if (deps.cfg.environment === 'production') headers.set('strict-transport-security', 'max-age=31536000');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export function createApp(deps: Deps): (req: Request) => Promise<Response> {
  const router = new Router();
  publicRoutes(router);
  adminAuthRoutes(router);
  fileRoutes(router);
  communityRoutes(router);
  adminRoutes(router);

  return async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    let res: Response;
    try {
      assertSameOrigin(req, deps.cfg.trustedOrigins, url);
      const match = router.match(req.method, url.pathname);
      if (!match) throw notFound();
      const c = makeCtx(req, deps, url, match.params);
      // Authorisation happens here, before any handler runs. The path check is a second lock on /api/admin.
      if (match.route.access === 'admin' || url.pathname.startsWith('/api/admin/')) {
        if (match.route.access !== 'admin') throw forbidden();
        await c.requireAdmin();
      }
      res = await match.route.handler(c);
    } catch (err) {
      if (err instanceof HttpError) {
        res = json({ error: { code: err.code, message: err.message, fields: err.fields } }, err.status, err.headers);
      } else {
        // Details go to the server log only; the client gets a generic message.
        console.error('Unhandled error', req.method, url.pathname, err);
        res = json({ error: { code: 'internal', message: 'সার্ভারে সমস্যা হয়েছে। একটু পরে আবার চেষ্টা করুন।' } }, 500);
      }
    }
    return withSecurityHeaders(res, deps);
  };
}
