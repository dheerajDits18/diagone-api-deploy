import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppSettingEntity, AuditEventEntity } from '../database/entities';
import { AccessPolicyService } from './access-policy.service';
import { AuditService } from './audit.service';
import { CounterService } from './counter.service';
import { EmailService } from './email.service';
import { NotifyService } from './notify.service';
import { SettingsService } from './settings.service';
import { StorageService } from './storage.service';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([AuditEventEntity, AppSettingEntity])],
  providers: [AuditService, NotifyService, CounterService, StorageService, AccessPolicyService, SettingsService, EmailService],
  exports: [AuditService, NotifyService, CounterService, StorageService, AccessPolicyService, SettingsService, EmailService],
})
export class CoreModule {}
