import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { Icd10CodeDto, WindowPickDto } from './common.dto';

const STATUSES = [
  'draft',
  'received',
  'needs_information',
  'new',
  'insurance_verified',
  'scheduled',
  'no_show',
  'test_in_progress',
  'test_performed',
  'pending_result',
  'report_in_progress',
  'result_finalized',
  'delivered',
  'delivery_failed',
  'closed',
  'cancelled',
];

export class ListOrdersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Comma-separated statuses' })
  @IsOptional()
  @IsString()
  status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() practiceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() patientId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() diagoneLocationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() technicianId?: string;
  @ApiPropertyOptional({ enum: ['portal', 'fax', 'email'] })
  @IsOptional()
  @IsIn(['portal', 'fax', 'email'])
  source?: string;
}

const MISSING = {
  practiceLocationId: 'Choose the clinic location.',
  referringProviderId: 'Choose who requested the order.',
  patientId: 'Choose a patient.',
  diagoneLocationId: 'Choose a location for the visit.',
  testIds: 'Choose at least one test.',
};

/** Something every order must have. */
const RequiredId = (message: string) =>
  applyDecorators(
    ApiProperty(),
    IsNotEmpty({ message }),
    IsString(),
    MaxLength(40),
  );
/** The same in a change: it may be left out, but not emptied. `IsOptional` would let null through. */
const ChangedId = (message: string) =>
  applyDecorators(
    ApiPropertyOptional(),
    ValidateIf((_, value) => value !== undefined),
    IsNotEmpty({ message }),
    IsString(),
    MaxLength(40),
  );

/**
 * What an order may have when it is made and when it is changed. A field that one of the two requires
 * does not belong here: `IsOptional` is inherited, and would switch off the subclass's own checks.
 */
export class OrderFieldsDto {
  @ApiPropertyOptional({
    description:
      'Required for Diagone staff; practice users always order for their own practice.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  practiceId?: string;
  @ApiPropertyOptional({ type: [Icd10CodeDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => Icd10CodeDto)
  diagnosisCodes?: Icd10CodeDto[];
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  clinicalNote?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  technicianNote?: string;
  @ApiPropertyOptional({ enum: ['insurance', 'self_pay'] })
  @IsOptional()
  @IsIn(['insurance', 'self_pay'])
  insurancePaymentType?: 'insurance' | 'self_pay';
  @ApiPropertyOptional({
    type: WindowPickDto,
    description: 'Requested window (portal orders).',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => WindowPickDto)
  appointment?: WindowPickDto;
}

export class CreateOrderDto extends OrderFieldsDto {
  @RequiredId(MISSING.practiceLocationId) practiceLocationId!: string;
  @RequiredId(MISSING.referringProviderId) referringProviderId!: string;
  @RequiredId(MISSING.patientId) patientId!: string;
  @RequiredId(MISSING.diagoneLocationId) diagoneLocationId!: string;
  @ApiProperty({ type: [String] })
  @IsArray({ message: MISSING.testIds })
  @ArrayMinSize(1, { message: MISSING.testIds })
  @ArrayMaxSize(20)
  @IsString({ each: true })
  testIds!: string[];
  @ApiPropertyOptional({
    description: 'Submit straight away (places the hold).',
  })
  @IsOptional()
  @IsBoolean()
  submit?: boolean;
}

export class UpdateOrderDto extends OrderFieldsDto {
  @ChangedId(MISSING.practiceLocationId) practiceLocationId?: string;
  @ChangedId(MISSING.referringProviderId) referringProviderId?: string;
  @ChangedId(MISSING.patientId) patientId?: string;
  @ChangedId(MISSING.diagoneLocationId) diagoneLocationId?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  testIds?: string[];
  @ApiPropertyOptional({
    description: 'Optimistic lock: the version you loaded.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  version?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  missingInfo?: string;
  @ApiPropertyOptional({
    description: 'Audit action label, e.g. "Clinical note edited".',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  action?: string;
}

export class OrderNoteDto {
  @ApiProperty({ enum: ['operation', 'technician'] })
  @IsIn(['operation', 'technician'])
  kind!: 'operation' | 'technician';
  @ApiProperty() @IsString() @MaxLength(4000) text!: string;
}

export class TestInsuranceDto {
  @ApiProperty({ enum: ['checking', 'covered', 'self_pay', 'denied'] })
  @IsIn(['checking', 'covered', 'self_pay', 'denied'])
  result!: 'checking' | 'covered' | 'self_pay' | 'denied';
  @ApiPropertyOptional({ description: 'Cents' })
  @IsOptional()
  @IsInt()
  @Min(0)
  amountOwed?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() priorAuthRequired?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  priorAuthNote?: string;
}

export class InsuranceDetailsDto {
  @ApiProperty() @IsString() @MaxLength(160) provider!: string;
  @ApiProperty({ enum: ['insurance', 'self_pay'] })
  @IsIn(['insurance', 'self_pay'])
  paymentType!: 'insurance' | 'self_pay';
  @ApiProperty() @IsString() @MaxLength(40) testCode!: string;
  @ApiProperty({ description: 'Total cents owed, split across tests' })
  @IsInt()
  @Min(0)
  amountOwed!: number;
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  verifiedTestIds!: string[];
  @ApiPropertyOptional({
    type: [String],
    description:
      'Tests the insurer denied. They stay unverified, so the order stays "new".',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  deniedTestIds?: string[];
}

export { STATUSES as ORDER_STATUSES };
