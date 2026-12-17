import { Module } from '@nestjs/common';
import { OrderStore } from '../orders/services/order-store.service';
import { AuditController } from './audit.controller';

@Module({ controllers: [AuditController], providers: [OrderStore] })
export class AuditModule {}
