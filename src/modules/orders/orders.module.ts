import { Module } from '@nestjs/common';
import { IntakeController } from './controllers/intake.controller';
import { OrdersController } from './controllers/orders.controller';
import { ReportsController } from './controllers/reports.controller';
import { SchedulingController } from './controllers/scheduling.controller';
import { TestingController } from './controllers/testing.controller';
import { HoldSweeper } from './hold-sweeper.service';
import { AvailabilityService } from './services/availability.service';
import { BookingService } from './services/booking.service';
import { DeliveryGateway } from './services/delivery.gateway';
import { IntakeService } from './services/intake.service';
import { OrderStore } from './services/order-store.service';
import { OrdersService } from './services/orders.service';
import { ReportService } from './services/report.service';
import { TestingService } from './services/testing.service';

/** Order lifecycle: portal orders, holds and booking, intake, testing, diagnosis and delivery. */
@Module({
  controllers: [OrdersController, SchedulingController, TestingController, ReportsController, IntakeController],
  providers: [OrderStore, OrdersService, AvailabilityService, BookingService, TestingService, ReportService, IntakeService, DeliveryGateway, HoldSweeper],
  exports: [OrdersService, AvailabilityService, ReportService, HoldSweeper],
})
export class OrdersModule {}
