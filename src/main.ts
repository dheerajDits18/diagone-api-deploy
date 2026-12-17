import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import type { Env } from './config/env';
import { ConfigService } from '@nestjs/config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  const config = app.get(ConfigService<Env, true>);
  configureApp(app);

  const swagger = new DocumentBuilder()
    .setTitle('Diagone API')
    .setDescription(
      'Backend for the Diagone portal. Every response is wrapped as `{ success, data, message?, meta? }`; errors as `{ success: false, data: null, message, error: { code, details, requestId } }`.',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, swagger), { swaggerOptions: { persistAuthorization: true } });

  const port = config.get('PORT', { infer: true });
  await app.listen(port);
  Logger.log(`Diagone API on http://localhost:${port}/api/v1 (docs at /api/docs)`, 'Bootstrap');
}
void bootstrap();

