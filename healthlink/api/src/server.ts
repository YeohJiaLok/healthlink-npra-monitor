import { buildApp } from './app.ts';
import { config, host, port, trustProxy } from './config.ts';

const app = await buildApp(config, {
  trustProxy,
  logger: { level: process.env.LOG_LEVEL ?? 'info', redact: ['req.headers.cookie', 'req.headers.authorization'] },
});
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => app.close().then(() => process.exit(0)));
await app.listen({ port, host });
