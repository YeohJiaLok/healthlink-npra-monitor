import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyServerOptions } from 'fastify';
import { existsSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { ZodError } from 'zod';
import type { Config } from './config.ts';
import { HttpError, loadSession, type Ctx } from './context.ts';
import { openDb } from './db.ts';
import { adminRoutes } from './routes/admin.ts';
import { authRoutes } from './routes/auth.ts';
import { consultationRoutes } from './routes/consultations.ts';
import { doctorRoutes } from './routes/doctors.ts';
import { recordRoutes } from './routes/records.ts';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const PRE_SESSION = new Set(['/auth/login', '/auth/register']);
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function buildApp(config: Config, options: FastifyServerOptions = {}) {
  const ctx: Ctx = { config, db: await openDb(config) };
  const app = Fastify({
    bodyLimit: 32 * 1024,
    ...options,
    // The web app calls /api/doctors; the same route also answers at /doctors as the brief asks.
    rewriteUrl: (req) => (req.url ?? '/').replace(/^\/api(?=\/)/, ''),
  });
  app.addHook('onClose', async () => ctx.db.close());

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"], // Angular injects component styles at runtime
        imgSrc: ["'self'", 'data:'], fontSrc: ["'self'"], connectSrc: ["'self'"],
        upgradeInsecureRequests: config.production ? [] : null,
      },
    },
    hsts: config.production,
  });
  await app.register(cookie);
  // Before the rate limit on purpose: a clinic shares one address, and page files must not use up its allowance.
  const hasWeb = existsSync(config.webRoot);
  if (hasWeb) await app.register(fastifyStatic, { root: config.webRoot, wildcard: false });
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });

  app.decorateRequest('user', null);
  app.decorateRequest('csrf', null);
  app.addHook('preValidation', async (req) => {
    loadSession(ctx, req);
    if (SAFE.has(req.method)) return;
    // CSRF: SameSite=Strict cookie, plus an origin check, plus a per-session token.
    const { origin } = req.headers;
    if (origin && !config.origins.includes(origin)) throw new HttpError(403, 'bad_origin', 'Request origin is not allowed.');
    if (PRE_SESSION.has(req.routeOptions.url ?? '')) return;
    if (req.user && !same(String(req.headers['x-csrf-token'] ?? ''), req.csrf!))
      throw new HttpError(403, 'bad_csrf', 'Your session needs refreshing. Reload the page and try again.');
  });
  app.addHook('onSend', async (req, reply) => {
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    // Personal data must not be left behind in shared caches.
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      const fields: Record<string, string> = {};
      for (const issue of err.issues) fields[issue.path.join('.') || '_'] ??= issue.message;
      return reply.code(400).send({ error: { code: 'validation', message: Object.values(fields)[0], fields } });
    }
    if (err instanceof HttpError)
      return reply.code(err.status).send({ error: { code: err.code, message: err.message, fields: err.fields } });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status === 429) return reply.code(429).send({ error: { code: 'rate_limited', message: 'Too many requests. Please slow down.' } });
    if (status < 500) return reply.code(status).send({ error: { code: 'bad_request', message: 'The request could not be read.' } });
    req.log.error(err);
    return reply.code(500).send({ error: { code: 'internal', message: 'Something went wrong. Please try again.' } });
  });

  app.get('/health', async () => ({ ok: true }));
  // Encapsulated so rate-limit and hooks above apply to every route.
  await app.register(async (api) => {
    authRoutes(api, ctx);
    doctorRoutes(api, ctx);
    consultationRoutes(api, ctx);
    recordRoutes(api, ctx);
    adminRoutes(api, ctx);
  });

  app.setNotFoundHandler((req, reply) => {
    const page = hasWeb && req.method === 'GET' && !req.originalUrl.startsWith('/api/') && req.headers.accept?.includes('text/html');
    return page
      ? reply.header('cache-control', 'no-cache').sendFile('index.html')
      : reply.code(404).send({ error: { code: 'not_found', message: 'Not found.' } });
  });
  return app;
}
