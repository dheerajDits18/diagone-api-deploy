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
  APP_URL: string;
  RUN_SCHEDULER: boolean;
  /** Send the final report by email and fax. Off by default: nothing is sent and the order stays result_finalized (B10). */
  REPORT_DELIVERY_ENABLED: boolean;
  /** Proxies in front of the API whose X-Forwarded-For is trusted (Render: 1). 0 trusts none. */
  TRUST_PROXY_HOPS: number;
  /** Shared with the frontend server. When it is sent, the client IP the frontend reports is trusted. Optional. */
  PROXY_SHARED_SECRET?: string;
  /** Object storage (S3 compatible, e.g. a Neon bucket). Optional: without it files are kept in Postgres. */
  S3?: {
    endpoint: string;
    region: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
  };
  /** Brevo, for invitation and password reset emails. Optional: without it no email is sent and replies say so. */
  EMAIL?: { apiKey: string; from: string; fromName: string };
  /** Claude, for the AI summary draft. Optional: without it the feature is off and reports are written and signed as before. */
  ANTHROPIC_API_KEY?: string;
}

/** Signing secret used only when NODE_ENV is explicitly development or test. It is public: never accept it elsewhere. */
export const DEV_ACCESS_SECRET = 'dev-only-access-secret-change-me-0123456789';
const NODE_ENVS: readonly Env['NODE_ENV'][] = [
  'development',
  'test',
  'production',
];

export function validateEnv(raw: Record<string, unknown>): Env {
  // A missing NODE_ENV gets production's rules, so a hosted service that forgets it cannot fall back to the public dev secret.
  const nodeEnv = (raw.NODE_ENV ?? 'production') as Env['NODE_ENV'];
  if (!NODE_ENVS.includes(nodeEnv))
    throw new Error(`NODE_ENV must be one of ${NODE_ENVS.join(', ')}`);
  const local = nodeEnv === 'development' || nodeEnv === 'test';
  const str = (k: string, d?: string) => {
    const v = raw[k];
    if (typeof v === 'string' && v.length > 0) return v;
    if (d !== undefined) return d;
    throw new Error(`Missing required environment variable ${k}`);
  };
  const bool = (k: string, d: boolean) =>
    raw[k] === undefined
      ? d
      : ['1', 'true', 'yes'].includes(String(raw[k]).toLowerCase());
  const num = (k: string, d: number) => {
    const n = raw[k] === undefined ? d : Number(raw[k]);
    if (!Number.isFinite(n)) throw new Error(`${k} must be a number`);
    return n;
  };
  const secret = str(
    'JWT_ACCESS_SECRET',
    local ? DEV_ACCESS_SECRET : undefined,
  );
  if (!local && secret.length < 32)
    throw new Error('JWT_ACCESS_SECRET must be at least 32 characters');
  if (!local && (secret === DEV_ACCESS_SECRET || secret.includes('change-me')))
    throw new Error(
      'JWT_ACCESS_SECRET must not be the development or example secret',
    );
  const hops = num('TRUST_PROXY_HOPS', local ? 0 : 1);
  if (!Number.isInteger(hops) || hops < 0)
    throw new Error('TRUST_PROXY_HOPS must be a whole number, 0 or more');
  const proxySecret =
    typeof raw.PROXY_SHARED_SECRET === 'string' &&
    raw.PROXY_SHARED_SECRET.length > 0
      ? raw.PROXY_SHARED_SECRET
      : undefined;
  if (proxySecret !== undefined && proxySecret.length < 32)
    throw new Error('PROXY_SHARED_SECRET must be at least 32 characters');
  if (proxySecret?.includes('change-me'))
    throw new Error('PROXY_SHARED_SECRET must not be an example value');
  const s3Keys = [
    'S3_ENDPOINT',
    'S3_REGION',
    'S3_BUCKET',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
  ] as const;
  const s3Set = s3Keys.filter(
    (k) => typeof raw[k] === 'string' && (raw[k] as string).length > 0,
  );
  if (s3Set.length > 0 && s3Set.length < s3Keys.length)
    throw new Error(
      `Object storage needs all of ${s3Keys.join(', ')}; some are missing`,
    );
  const S3 =
    s3Set.length === s3Keys.length
      ? {
          endpoint: raw.S3_ENDPOINT as string,
          region: raw.S3_REGION as string,
          bucket: raw.S3_BUCKET as string,
          accessKeyId: raw.S3_ACCESS_KEY_ID as string,
          secretAccessKey: raw.S3_SECRET_ACCESS_KEY as string,
        }
      : undefined;
  const brevoKey =
    typeof raw.BREVO_API_KEY === 'string' && raw.BREVO_API_KEY.length > 0
      ? raw.BREVO_API_KEY
      : undefined;
  const mailFrom =
    typeof raw.MAIL_FROM === 'string' && raw.MAIL_FROM.length > 0
      ? raw.MAIL_FROM
      : undefined;
  if (!!brevoKey !== !!mailFrom)
    throw new Error(
      'Email needs both BREVO_API_KEY and MAIL_FROM; one is missing',
    );
  if (mailFrom && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mailFrom))
    throw new Error('MAIL_FROM must be an email address');
  const EMAIL =
    brevoKey && mailFrom
      ? {
          apiKey: brevoKey,
          from: mailFrom,
          fromName: str('MAIL_FROM_NAME', 'Diagone'),
        }
      : undefined;
  const anthropicKey =
    typeof raw.ANTHROPIC_API_KEY === 'string' &&
    raw.ANTHROPIC_API_KEY.trim().length > 0
      ? raw.ANTHROPIC_API_KEY.trim()
      : undefined;
  return {
    NODE_ENV: nodeEnv,
    PORT: num('PORT', 4000),
    DATABASE_URL: str(
      'DATABASE_URL',
      !local ? undefined : 'postgres://diagone:diagone@localhost:5432/diagone',
    ),
    DB_SSL: bool('DB_SSL', false),
    DB_LOGGING: bool('DB_LOGGING', false),
    CORS_ORIGINS: str('CORS_ORIGINS', 'http://localhost:3000')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    JWT_ACCESS_SECRET: secret,
    JWT_ACCESS_TTL_SECONDS: num('JWT_ACCESS_TTL_SECONDS', 900),
    REFRESH_TTL_HOURS: num('REFRESH_TTL_HOURS', 12),
    APP_URL: str('APP_URL', 'http://localhost:3000'),
    RUN_SCHEDULER: bool('RUN_SCHEDULER', nodeEnv !== 'test'),
    REPORT_DELIVERY_ENABLED: bool('REPORT_DELIVERY_ENABLED', false),
    TRUST_PROXY_HOPS: hops,
    PROXY_SHARED_SECRET: proxySecret,
    S3,
    EMAIL,
    ANTHROPIC_API_KEY: anthropicKey,
  };
}
