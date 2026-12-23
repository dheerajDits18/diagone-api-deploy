import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import { clientIpMiddleware } from './common/client-ip';
import { requestIdMiddleware } from './common/request-id.middleware';
import { UuidParamsPipe } from './common/uuid-params.pipe';
import type { Env } from './config/env';

/** Shared by main.ts and the e2e tests so both run the same pipeline. */
export function configureApp(app: INestApplication): void {
  const config = app.get(ConfigService<Env, true>);
  // Behind Render's proxy, req.ip must come from X-Forwarded-For, or every caller looks like the proxy.
  const hops = config.get('TRUST_PROXY_HOPS', { infer: true });
  if (hops > 0)
    (
      app.getHttpAdapter().getInstance() as {
        set(key: string, value: unknown): void;
      }
    ).set('trust proxy', hops);
  app.setGlobalPrefix('api/v1', { exclude: ['health'] });
  app.use(helmet());
  app.use(requestIdMiddleware);
  // Before the guards, so rate limits and audit see the client IP the frontend server reports.
  app.use(
    clientIpMiddleware(config.get('PROXY_SHARED_SECRET', { infer: true })),
  );
  app.enableCors({
    origin: config.get('CORS_ORIGINS', { infer: true }),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Request-Id',
      'If-Match',
      'Idempotency-Key',
    ],
    exposedHeaders: ['X-Request-Id'],
  });
  app.useGlobalPipes(
    new UuidParamsPipe(),
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.enableShutdownHooks();
}
