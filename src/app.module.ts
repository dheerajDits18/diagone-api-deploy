import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { THROTTLERS } from './common/throttle';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { validateEnv, type Env } from './config/env';
import { CoreModule } from './core/core.module';
import { dataSourceOptions } from './database/data-source';
import { ENTITIES } from './database/entities';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { CompaniesModule } from './modules/companies/companies.module';
import { HealthModule } from './modules/health/health.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PatientsModule } from './modules/patients/patients.module';
import { PracticesModule } from './modules/practices/practices.module';
import { RbacModule } from './modules/rbac/rbac.module';
import { ReferenceModule } from './modules/reference/reference.module';
import { TestBuilderModule } from './modules/test-builder/test-builder.module';
import { UsersModule } from './modules/users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
      cache: true,
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        dataSourceOptions(config.get('DATABASE_URL', { infer: true }), {
          ssl: config.get('DB_SSL', { infer: true }),
          logging: config.get('DB_LOGGING', { infer: true }),
        }),
    }),
    TypeOrmModule.forFeature(ENTITIES),
    ThrottlerModule.forRoot(THROTTLERS),
    ScheduleModule.forRoot(),
    CoreModule,
    AuthModule,
    RbacModule,
    UsersModule,
    CompaniesModule,
    PracticesModule,
    PatientsModule,
    ReferenceModule,
    TestBuilderModule,
    OrdersModule,
    // Closed until their records are kept apart by company (D4): billing and invoices, messages,
    // tasks and notifications, and the dashboard. Training is closed the same way. Their code is
    // kept as it is; import a module here again only once its reads are filtered by company.
    AuditModule,
    HealthModule,
  ],
  providers: [
    // JWT first, so the throttler can key signed-in calls by user (see common/throttle.ts).
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
