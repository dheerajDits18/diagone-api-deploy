import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { DATE_RE } from '../../../common/utils/dates';
import { CreatePatientDto } from '../../patients/patient.dto';
import { Icd10CodeDto, WINDOW_RE } from './common.dto';

export class ListIntakeQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Comma-separated statuses; deleted items are hidden unless asked for.' }) @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional({ enum: ['fax', 'email'] }) @IsOptional() @IsIn(['fax', 'email']) channel?: 'fax' | 'email';
}

export class UpdateIntakeDto {
  @ApiPropertyOptional({ enum: ['referral', 'insurance', 'records', 'other'] }) @IsOptional() @IsIn(['referral', 'insurance', 'records', 'other']) tag?: 'referral' | 'insurance' | 'records' | 'other';
  @ApiPropertyOptional({ enum: ['new', 'in_review', 'needs_information'] }) @IsOptional() @IsIn(['new', 'in_review', 'needs_information']) status?: 'new' | 'in_review' | 'needs_information';
  @ApiPropertyOptional({ description: 'Assign the caller ID / sender to a practice (remembered for future faxes).' }) @IsOptional() @IsString() matchedPracticeId?: string;
}

export class DirectBookingDto {
  @ApiProperty() @Matches(DATE_RE) date!: string;
  @ApiProperty() @Matches(WINDOW_RE) windowId!: string;
  @ApiProperty() @IsString() @MaxLength(40) technicianId!: string;
}

export class ConvertIntakeDto {
  @ApiProperty() @IsString() practiceId!: string;
  @ApiProperty() @IsString() practiceLocationId!: string;
  @ApiProperty() @IsString() referringProviderId!: string;
  @ApiPropertyOptional({ description: 'Existing patient; or pass `patient` to create one.' }) @IsOptional() @IsString() patientId?: string;
  @ApiPropertyOptional({ type: CreatePatientDto }) @IsOptional() @ValidateNested() @Type(() => CreatePatientDto) patient?: CreatePatientDto;
  @ApiProperty() @IsString() diagoneLocationId!: string;
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsString({ each: true }) testIds!: string[];
  @ApiPropertyOptional({ type: [Icd10CodeDto] }) @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => Icd10CodeDto) diagnosisCodes?: Icd10CodeDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) clinicalNote?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) technicianNote?: string;
  @ApiPropertyOptional({ enum: ['insurance', 'self_pay'] }) @IsOptional() @IsIn(['insurance', 'self_pay']) insurancePaymentType?: 'insurance' | 'self_pay';
  @ApiPropertyOptional({ type: DirectBookingDto, description: 'Operator books directly (no hold). Omit and give missingInfo to hold for information.' })
  @IsOptional() @ValidateNested() @Type(() => DirectBookingDto) booking?: DirectBookingDto;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) missingInfo?: string;
  @ApiPropertyOptional({ description: 'Create even if an open order exists for the same patient and tests.' }) @IsOptional() @IsBoolean() force?: boolean;
}

export class CreateIntakeDto {
  @ApiProperty({ enum: ['fax', 'email'] }) @IsIn(['fax', 'email']) channel!: 'fax' | 'email';
  @ApiProperty() @IsString() @MaxLength(254) from!: string;
  @ApiProperty() @IsString() @MaxLength(300) subject!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() pages?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) patientName?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE_RE) dob?: string;
  @ApiPropertyOptional({ description: 'Comma-separated test ids' }) @IsOptional() @IsString() tests?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) referringProvider?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) diagnosis?: string;
}
