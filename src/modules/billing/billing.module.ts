import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module';
import { OrderStore } from '../orders/services/order-store.service';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';

@Module({ imports: [OrdersModule], controllers: [BillingController], providers: [BillingService, OrderStore] })
export class BillingModule {}
