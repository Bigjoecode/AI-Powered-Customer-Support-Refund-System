import { randomBytes } from 'node:crypto';

export interface Config {
  port: number;
  databasePath: string;
  openaiApiKey: string;
  openaiModel: string;
  anthropicApiKey: string;
  anthropicModel: string;
  adminPassword: string;
  sessionSecret: string;
}

/** Docker Compose passes unset variables as empty strings, so blank counts as missing. */
const read = (env: NodeJS.ProcessEnv, name: string, fallback: string) => env[name]?.trim() || fallback;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: Number(read(env, 'PORT', '4000')),
    databasePath: read(env, 'DATABASE_PATH', 'data/refunds.db'),
    openaiApiKey: read(env, 'OPENAI_API_KEY', ''),
    openaiModel: read(env, 'OPENAI_MODEL', 'gpt-6.2-sol'),
    anthropicApiKey: read(env, 'ANTHROPIC_API_KEY', ''),
    anthropicModel: read(env, 'ANTHROPIC_MODEL', 'claude-opus-5-5'),
    adminPassword: read(env, 'ADMIN_PASSWORD', 'support-demo'),
    // A random secret is safe by default; the only cost is that a restart signs everyone out.
    sessionSecret: read(env, 'SESSION_SECRET', randomBytes(32).toString('hex')),
  };
}
