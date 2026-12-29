import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../common/auth-user';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { PerformanceQueryDto } from './performance.dto';
import { PerformanceService } from './performance.service';

/** The owner's dashboard. As with the deadlines, the service also checks for the owner role. */
@ApiTags('Company performance')
@ApiBearerAuth()
@RequirePermissions('company:profile')
@Controller('company/performance')
export class PerformanceController {
  constructor(private readonly performance: PerformanceService) {}

  @Get()
  @ApiOperation({
    summary:
      "Your company's turnaround times, late reports and orders by clinic. No patient data.",
  })
  get(@CurrentUser() user: AuthUser, @Query() q: PerformanceQueryDto) {
    return this.performance.get(user, q.days);
  }
}
