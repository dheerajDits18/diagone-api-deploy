import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Min,
} from 'class-validator';
import { DATE_RE } from '../../common/utils/dates';
import { US_TIME_ZONES } from '../../common/utils/time-zones';

/** All four values together. The service checks the limits, because one depends on another. */
export class DeadlineRulesDto {
  @ApiProperty({ example: 1 }) @IsInt() verifyDays!: number;
  @ApiProperty({ example: 1 }) @IsInt() releaseDays!: number;
  @ApiProperty({ example: 2 }) @IsInt() reportDueDays!: number;
  @ApiProperty({ example: 1, description: '0 means no warning.' })
  @IsInt()
  reportWarningDays!: number;
  @ApiProperty({
    description:
      'The version you read (0 before the first save). A stale one is refused with VERSION_CONFLICT.',
  })
  @IsInt()
  @Min(0)
  version!: number;
}

export class ClosedDayDto {
  @ApiProperty({ example: '2027-03-12' })
  @Matches(DATE_RE)
  @IsDateString({ strict: true })
  date!: string;
  @ApiProperty({ example: 'Staff training' })
  @IsString()
  @Length(1, 120)
  @Matches(/\S/, { message: 'reason must not be empty' })
  reason!: string;
  @ApiPropertyOptional({
    description:
      'Send true to close a day that has visits, after showing them. Without it the reply is CLOSED_DAY_HAS_VISITS with the visits.',
  })
  @IsOptional()
  @IsBoolean()
  confirmVisits?: boolean;
}

export class TimeZoneDto {
  @ApiProperty({ enum: US_TIME_ZONES })
  @IsIn(US_TIME_ZONES)
  timeZone!: string;
}
