/** Validates environment variables at boot. Fails fast on missing secrets in production. */
export interface Env {
  NODE_ENV: 'development' | 'test' | 'production';
  PORT: number;
  DATABASE_URL: string;
  DB_SSL: boolean;
  DB_LOGGING: boolean;
  CORS_ORIGINS: string[];
  JWT_ACCESS_SECRET: string;
  JWT_ACCESS_TTL_SECONDS: number;
  REFRESH_TTL_HOURS: number;
  STORAGE_DIR: string;
  APP_URL: string;
  RUN_SCHEDULER: boolean;
}

export function validateEnv(raw: Record<string, unknown>): Env {
  const nodeEnv = (raw.NODE_ENV as Env['NODE_ENV']) ?? 'development';
  const str = (k: string, d?: string) => {
    const v = raw[k];
    if (typeof v === 'string' && v.length > 0) return v;
    if (d !== undefined) return d;
    throw new Error(`Missing required environment variable ${k}`);
  };
  const bool = (k: string, d: boolean) => (raw[k] === undefined ? d : ['1', 'true', 'yes'].includes(String(raw[k]).toLowerCase()));
  const num = (k: string, d: number) => {
    const n = raw[k] === undefined ? d : Number(raw[k]);
    if (!Number.isFinite(n)) throw new Error(`${k} must be a number`);
    return n;
  };
  const secret = str('JWT_ACCESS_SECRET', nodeEnv === 'production' ? undefined : 'dev-only-access-secret-change-me-0123456789');
  if (nodeEnv === 'production' && secret.length < 32) throw new Error('JWT_ACCESS_SECRET must be at least 32 characters');
  return {
    NODE_ENV: nodeEnv,
    PORT: num('PORT', 4000),
    DATABASE_URL: str('DATABASE_URL', nodeEnv === 'production' ? undefined : 'postgres://diagone:diagone@localhost:5432/diagone'),
    DB_SSL: bool('DB_SSL', false),
    DB_LOGGING: bool('DB_LOGGING', false),
    CORS_ORIGINS: str('CORS_ORIGINS', 'http://localhost:3000').split(',').map((s) => s.trim()).filter(Boolean),
    JWT_ACCESS_SECRET: secret,
    JWT_ACCESS_TTL_SECONDS: num('JWT_ACCESS_TTL_SECONDS', 900),
    REFRESH_TTL_HOURS: num('REFRESH_TTL_HOURS', 12),
    STORAGE_DIR: str('STORAGE_DIR', './storage'),
    APP_URL: str('APP_URL', 'http://localhost:3000'),
    RUN_SCHEDULER: bool('RUN_SCHEDULER', nodeEnv !== 'test'),
  };
}
