import { Module } from '@nestjs/common';
import { OrdersController } from './controllers/orders.controller';
import { ReportsController } from './controllers/reports.controller';
import { SchedulingController } from './controllers/scheduling.controller';
import { TestingController } from './controllers/testing.controller';
import { HoldSweeper } from './hold-sweeper.service';
import { AvailabilityService } from './services/availability.service';
import { BookingService } from './services/booking.service';
import { DeliveryGateway } from './services/delivery.gateway';
import { IntakeService } from './services/intake.service';
import { NoFreeTimeService } from './services/no-free-time.service';
import { OrderStore } from './services/order-store.service';
import { OrderVersionsService } from './services/order-versions.service';
import { OrdersService } from './services/orders.service';
import { PreparationService } from './services/preparation.service';
import { ReportService } from './services/report.service';
import { SummaryDraftService } from './services/summary-draft.service';
import { TestingService } from './services/testing.service';
import {
  ClaudeSummaryWriter,
  SummaryWriter,
} from './summary-draft/summary-writer';

/** Order lifecycle: portal orders, holds and booking, intake, testing, diagnosis and delivery. */
@Module({
  // IntakeController is closed until intake is kept apart by company (D4); see app.module.ts.
  controllers: [
    OrdersController,
    SchedulingController,
    TestingController,
    ReportsController,
  ],
  providers: [
    OrderStore,
    OrderVersionsService,
    OrdersService,
    AvailabilityService,
    NoFreeTimeService,
    BookingService,
    TestingService,
    ReportService,
    SummaryDraftService,
    { provide: SummaryWriter, useClass: ClaudeSummaryWriter },
    PreparationService,
    IntakeService,
    DeliveryGateway,
    HoldSweeper,
  ],
  exports: [OrdersService, AvailabilityService, ReportService, HoldSweeper],
})
export class OrdersModule {}
