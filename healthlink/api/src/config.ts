import { resolve } from 'node:path';

const env = process.env;
const production = env.NODE_ENV === 'production';

export interface Config {
  production: boolean;
  /** Seeds demo accounts into an empty database. Never on in production. */
  demo: boolean;
  dbPath: string;
  origins: string[];
  loginLimit: number;
  webRoot: string;
}

export const config: Config = {
  production,
  demo: !production,
  dbPath: env.DB_PATH ?? resolve(import.meta.dirname, '../data/healthlink.sqlite'),
  origins: (env.ALLOWED_ORIGINS ?? 'http://localhost:4200,http://localhost:4300,http://127.0.0.1:4300').split(','),
  loginLimit: 8,
  webRoot: resolve(import.meta.dirname, '../../web/dist/web/browser'),
};
export const port = Number(env.PORT ?? 4300);
export const host = env.HOST ?? '127.0.0.1';
export const trustProxy = env.TRUST_PROXY === 'true';
