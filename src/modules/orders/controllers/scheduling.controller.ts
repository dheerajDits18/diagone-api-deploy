import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../../common/auth-user';
import {
  CurrentUser,
  RequireAnyPermission,
  RequirePermissions,
  ResponseMessage,
} from '../../../common/decorators';
import {
  AvailabilityQueryDto,
  CalendarQueryDto,
  CapacityQueryDto,
  ConfirmBookingDto,
  CreateSlotConfigDto,
  EligibleQueryDto,
  ListSlotConfigsQueryDto,
  MoveToTodayDto,
  SuggestionsQueryDto,
} from '../dto/booking.dto';
import { WindowPickDto } from '../dto/common.dto';
import { AvailabilityService } from '../services/availability.service';
import { BookingService } from '../services/booking.service';
import { NoFreeTimeService } from '../services/no-free-time.service';

@ApiTags('Scheduling')
@ApiBearerAuth()
@Controller()
export class SchedulingController {
  constructor(
    private readonly availability: AvailabilityService,
    private readonly booking: BookingService,
    private readonly noFreeTime: NoFreeTimeService,
  ) {}

  @Get('scheduling/suggestions')
  @RequirePermissions('order:create')
  @ApiOperation({
    summary:
      'Closest Diagone locations for a practice location (same state first, straight-line miles).',
  })
  suggestions(@CurrentUser() user: AuthUser, @Query() q: SuggestionsQueryDto) {
    return this.availability.suggestions(
      user,
      q.practiceLocationId,
      q.limit ?? 5,
    );
  }

  @Get('scheduling/availability')
  @RequireAnyPermission(
    'order:create',
    'booking:confirm',
    'booking:direct_book',
  )
  @ApiOperation({
    summary: 'Up to 5 pooled windows per business day with remaining capacity.',
  })
  availabilityFor(
    @CurrentUser() user: AuthUser,
    @Query() q: AvailabilityQueryDto,
  ) {
    return this.availability.availability(
      user,
      q.locationId,
      q.testIds,
      q.from,
      q.days ?? 10,
      q.excludeOrderId,
    );
  }

  @Get('scheduling/no-free-time')
  @RequireAnyPermission(
    'order:create',
    'booking:confirm',
    'booking:direct_book',
  )
  @ApiOperation({
    summary:
      'Why a location has no free time for these tests, and another location of the company that has one. Names no technician.',
  })
  whyNoFreeTime(
    @CurrentUser() user: AuthUser,
    @Query() q: AvailabilityQueryDto,
  ) {
    return this.noFreeTime.explain(
      user,
      q.locationId,
      q.testIds,
      q.from,
      q.days ?? 10,
      q.excludeOrderId,
    );
  }

  @Get('scheduling/calendar')
  @RequirePermissions('schedule:view')
  @ApiOperation({
    summary: 'Booked sessions for a location/technician and date range.',
  })
  calendar(@CurrentUser() user: AuthUser, @Query() q: CalendarQueryDto) {
    return this.booking.calendar(
      user,
      q.locationId,
      q.from,
      q.to,
      q.technicianId,
    );
  }

  @Get('scheduling/capacity')
  @RequireAnyPermission('booking:confirm', 'booking:direct_book')
  @ApiOperation({
    summary:
      'Sessions per business day, location and window (capacity, booked, free) for the operations schedule.',
  })
  capacity(@CurrentUser() user: AuthUser, @Query() q: CapacityQueryDto) {
    return this.availability.capacity(user, q.from, q.to, q.locationId);
  }

  @Get('orders/:id/eligible-technicians')
  @RequireAnyPermission('booking:confirm', 'booking:direct_book')
  eligible(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query() q: EligibleQueryDto,
  ) {
    return this.booking.eligibleForOrder(user, id, q.date, q.windowId);
  }

  @Post('orders/:id/confirm')
  @RequirePermissions('booking:confirm')
  @HttpCode(200)
  @ResponseMessage('Booking confirmed.')
  @ApiOperation({
    summary:
      'Confirm the held window and assign a technician (insurance must be verified).',
  })
  confirm(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ConfirmBookingDto,
  ) {
    return this.booking.confirm(user, id, dto.technicianId);
  }

  @Post('orders/:id/move')
  @RequirePermissions('booking:confirm')
  @HttpCode(200)
  @ResponseMessage('Moved to the new window.')
  @ApiOperation({
    summary:
      'Move to another window; the hold is recalculated and the technician released.',
  })
  move(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: WindowPickDto,
  ) {
    return this.booking.move(user, id, dto.date, dto.windowId);
  }

  @Get('orders/:id/move-to-today')
  @RequirePermissions('booking:confirm')
  @ApiOperation({
    summary: 'Who is free today, for a confirmed visit booked on another day.',
  })
  moveToTodayOptions(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.booking.moveToTodayOptions(user, id);
  }

  @Post('orders/:id/move-to-today')
  @RequirePermissions('booking:confirm')
  @HttpCode(200)
  @ResponseMessage('Moved to today.')
  @ApiOperation({
    summary:
      'Move a confirmed visit to today. The time, technician and patient call are kept unless others are given.',
  })
  moveToToday(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: MoveToTodayDto,
  ) {
    return this.booking.moveToToday(user, id, dto);
  }

  @Get('slot-configs')
  @RequirePermissions('schedule:view')
  listSlotConfigs(
    @CurrentUser() user: AuthUser,
    @Query() q: ListSlotConfigsQueryDto,
  ) {
    return this.booking.listSlotConfigs(user, q);
  }

  @Post('slot-configs')
  @RequirePermissions('booking:direct_book')
  addSlotConfig(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateSlotConfigDto,
  ) {
    return this.booking.addSlotConfig(user, dto);
  }
}
