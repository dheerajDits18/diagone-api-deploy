import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../common/auth-user';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import {
  ClosedDayDto,
  DeadlineRulesDto,
  TimeZoneDto,
} from './deadline-settings.dto';
import { DeadlineSettingsService } from './deadline-settings.service';

/**
 * The signed-in owner's own company: its deadlines and extra closed days. The permission alone is not
 * enough, because an owner can give it to a custom role: the service also checks for the owner role.
 */
@ApiTags('Company deadlines')
@ApiBearerAuth()
@RequirePermissions('company:profile')
@Controller('company/deadlines')
export class DeadlineSettingsController {
  constructor(private readonly deadlines: DeadlineSettingsService) {}

  @Get()
  @ApiOperation({
    summary:
      "Your company's deadlines with their defaults and limits, closed days and the shared holidays.",
  })
  get(@CurrentUser() user: AuthUser) {
    return this.deadlines.get(user);
  }

  @Put()
  @ApiOperation({
    summary: 'Change the deadlines. Dates already set on orders do not move.',
  })
  save(@CurrentUser() user: AuthUser, @Body() dto: DeadlineRulesDto) {
    return this.deadlines.save(user, dto);
  }

  @Get('history')
  @ApiOperation({ summary: 'Who changed what, newest first.' })
  history(@CurrentUser() user: AuthUser, @Query() q: PaginationQueryDto) {
    return this.deadlines.history(user, q);
  }

  @Put('locations/:id/time-zone')
  @ApiOperation({
    summary:
      "Set a location's time zone. Deadlines set from now on use it; those already on orders do not move.",
  })
  setTimeZone(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: TimeZoneDto,
  ) {
    return this.deadlines.setTimeZone(user, id, dto.timeZone);
  }

  @Post('closed-days')
  @ApiOperation({
    summary:
      'Close a day. When it has visits, the first try is refused with their order numbers; send confirmVisits to close it anyway. The visits stay booked.',
  })
  close(@CurrentUser() user: AuthUser, @Body() dto: ClosedDayDto) {
    return this.deadlines.closeDay(user, dto);
  }

  @Delete('closed-days/:id')
  @ApiOperation({ summary: 'Open a closed day again (today or later).' })
  reopen(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.deadlines.reopenDay(user, id);
  }
}
