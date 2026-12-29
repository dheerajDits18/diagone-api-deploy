import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PageQueryDto } from '../../../common/dto/pagination.dto';
import { DATE_RE } from '../../../common/utils/dates';
import { WINDOW_RE } from './common.dto';

const csv = ({ value }: { value: unknown }) =>
  typeof value === 'string'
    ? value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : value;

export class ConfirmBookingDto {
  @ApiProperty({ example: 't_jordan' })
  @IsString()
  @MaxLength(40)
  technicianId!: string;
}

/** Left out: the booked time and technician are kept. */
export class MoveToTodayDto {
  @ApiPropertyOptional({ example: 'w2' })
  @IsOptional()
  @Matches(WINDOW_RE)
  windowId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  technicianId?: string;
}

export class AvailabilityQueryDto {
  @ApiProperty({ example: 'dl_austin_s' })
  @IsString()
  @MaxLength(40)
  locationId!: string;
  @ApiProperty({ example: 'cal,aht', description: 'Comma-separated test ids' })
  @Transform(csv)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  testIds!: string[];
  @ApiPropertyOptional({ example: '2026-12-21' })
  @IsOptional()
  @Matches(DATE_RE)
  from?: string;
  @ApiPropertyOptional({ default: 10, maximum: 60 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(60)
  days?: number;
  @ApiPropertyOptional({
    description: 'Ignore this order’s own hold (when moving it).',
  })
  @IsOptional()
  @IsString()
  excludeOrderId?: string;
}

export class SuggestionsQueryDto {
  @ApiProperty() @IsString() @MaxLength(40) practiceLocationId!: string;
  @ApiPropertyOptional({ default: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  limit?: number;
}

export class EligibleQueryDto {
  @ApiPropertyOptional() @IsOptional() @Matches(DATE_RE) date?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(WINDOW_RE) windowId?: string;
}

export class CalendarQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() locationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() technicianId?: string;
  @ApiProperty() @Matches(DATE_RE) from!: string;
  @ApiProperty() @Matches(DATE_RE) to!: string;
}

export class CapacityQueryDto {
  @ApiPropertyOptional({
    description: 'One location; all active locations when left out.',
  })
  @IsOptional()
  @IsString()
  locationId?: string;
  @ApiProperty() @Matches(DATE_RE) from!: string;
  @ApiProperty({ description: 'At most 62 days after from, counting both.' })
  @Matches(DATE_RE)
  to!: string;
}

export class ListSlotConfigsQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() locationId?: string;
}

export class CreateSlotConfigDto {
  @ApiProperty() @IsString() @MaxLength(40) locationId!: string;
  @ApiProperty({ enum: ['Weekly', 'Monthly', 'Daily'] })
  @IsIn(['Weekly', 'Monthly', 'Daily'])
  occurrence!: 'Weekly' | 'Monthly' | 'Daily';
  @ApiProperty() @Matches(DATE_RE) startDate!: string;
  @ApiProperty() @Matches(DATE_RE) endDate!: string;
  @ApiProperty({ type: [String], example: ['w1', 'w2'] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @Matches(WINDOW_RE, { each: true })
  windows!: string[];
}
