import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  AppSettingEntity,
  AuditEventEntity,
  CompanyEntity,
  UserEntity,
} from '../database/entities';
import { AccessPolicyService } from './access-policy.service';
import { AuditService } from './audit.service';
import { CompanyCalendarService } from './company-calendar.service';
import { CounterService } from './counter.service';
import { EmailService } from './email.service';
import { FeaturesService } from './features.service';
import { NotifyService } from './notify.service';
import { SettingsService } from './settings.service';
import { StorageService } from './storage.service';
import { TestCatalogService } from './test-catalog.service';

@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature([
      AuditEventEntity,
      AppSettingEntity,
      CompanyEntity,
      UserEntity,
    ]),
  ],
  providers: [
    AuditService,
    NotifyService,
    CompanyCalendarService,
    CounterService,
    StorageService,
    AccessPolicyService,
    SettingsService,
    EmailService,
    FeaturesService,
    TestCatalogService,
  ],
  exports: [
    AuditService,
    NotifyService,
    CompanyCalendarService,
    CounterService,
    StorageService,
    AccessPolicyService,
    SettingsService,
    EmailService,
    FeaturesService,
    TestCatalogService,
  ],
})
export class CoreModule {}
