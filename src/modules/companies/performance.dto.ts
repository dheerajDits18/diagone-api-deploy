import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn } from 'class-validator';
import type { PerformanceDays } from '../../contracts/domain';

export const PERFORMANCE_DAYS: readonly PerformanceDays[] = [7, 30, 90];

export class PerformanceQueryDto {
  @ApiPropertyOptional({ enum: PERFORMANCE_DAYS, default: 30 })
  @Type(() => Number)
  @IsIn(PERFORMANCE_DAYS)
  days: PerformanceDays = 30;
}
