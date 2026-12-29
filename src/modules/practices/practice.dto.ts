import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Required, RequiredIfSent } from '../../common/dto/required';
import { PageQueryDto } from '../../common/dto/pagination.dto';
import { AddressDto } from '../patients/patient.dto';

const PHONE = /^[\d\s()+\-.]{7,20}$/;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export class WorkingHoursDto {
  @ApiProperty({ example: '08:00' }) @Matches(/^\d\d:\d\d$/) start!: string;
  @ApiProperty({ example: '17:30' }) @Matches(/^\d\d:\d\d$/) end!: string;
  @ApiProperty({ example: ['Mon', 'Tue'] })
  @IsArray()
  @IsIn(DAYS, { each: true })
  days!: string[];
}

export class NotifyPrefsDto {
  @ApiProperty() @IsBoolean() cancellations!: boolean;
  @ApiProperty() @IsBoolean() finalResults!: boolean;
  @ApiProperty() @IsBoolean() scheduling!: boolean;
  @ApiProperty() @IsBoolean() insurance!: boolean;
  @ApiProperty() @IsBoolean() dailySummary!: boolean;
}

const MISSING = {
  name: 'Enter the clinic name.',
  specialty: 'Enter the specialty.',
  phone: 'Enter the phone number.',
  fax: 'Enter the fax number.',
  reportEmail: 'Enter the email for reports.',
};

/** What may be left out both when it is made and when it is changed. */
export class PracticeFieldsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) ptan?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{2}-?\d{7}$/, { message: 'taxId must be an EIN (12-3456789).' })
  taxId?: string;
  @ApiPropertyOptional({ type: AddressDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AddressDto)
  billingAddress?: AddressDto;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/)
  color?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  transactionId?: string;
  @ApiPropertyOptional({ enum: ['onboarding', 'active', 'inactive'] })
  @IsOptional()
  @IsIn(['onboarding', 'active', 'inactive'])
  status?: 'onboarding' | 'active' | 'inactive';
  @ApiPropertyOptional({ enum: ['by_test', 'by_patient'] })
  @IsOptional()
  @IsIn(['by_test', 'by_patient'])
  billingType?: 'by_test' | 'by_patient';
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresTwoFactor?: boolean;
  @ApiPropertyOptional({ type: WorkingHoursDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => WorkingHoursDto)
  workingHours?: WorkingHoursDto;
}

export class CreatePracticeDto extends PracticeFieldsDto {
  @Required(MISSING.name) @IsString() @MaxLength(160) name!: string;
  @Required(MISSING.specialty) @IsString() @MaxLength(120) specialty!: string;
  @Required(MISSING.phone) @Matches(PHONE) phone!: string;
  @Required(MISSING.fax) @Matches(PHONE) fax!: string;
  @Required(MISSING.reportEmail) @IsEmail() reportEmail!: string;
}

export class UpdatePracticeDto extends PracticeFieldsDto {
  @RequiredIfSent(MISSING.name) @IsString() @MaxLength(160) name?: string;
  @RequiredIfSent(MISSING.specialty)
  @IsString()
  @MaxLength(120)
  specialty?: string;
  @RequiredIfSent(MISSING.phone) @Matches(PHONE) phone?: string;
  @RequiredIfSent(MISSING.fax) @Matches(PHONE) fax?: string;
  @RequiredIfSent(MISSING.reportEmail) @IsEmail() reportEmail?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) version?: number;
}

export class GeoDto {
  @ApiProperty() @IsNumber() @Min(-90) @Max(90) lat!: number;
  @ApiProperty() @IsNumber() @Min(-180) @Max(180) lng!: number;
}

export class PracticeLocationDto {
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiProperty({ type: AddressDto })
  @ValidateNested()
  @Type(() => AddressDto)
  address!: AddressDto;
  @ApiProperty({
    example: { lat: 30.25, lng: -97.75 },
    description:
      'Geocoded coordinates (a Geocoder adapter fills these in production).',
  })
  @ValidateNested()
  @Type(() => GeoDto)
  geo!: GeoDto;
}

export class ContactDto {
  @ApiPropertyOptional({ description: 'Pass to update an existing contact.' })
  @IsOptional()
  @IsString()
  id?: string;
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiProperty() @IsEmail() email!: string;
  @ApiProperty() @Matches(PHONE) phone!: string;
  @ApiProperty() @IsString() locationId!: string;
  @ApiProperty({ enum: ['Practice Admin', 'Practice Staff'] })
  @IsIn(['Practice Admin', 'Practice Staff'])
  role!: 'Practice Admin' | 'Practice Staff';
  @ApiProperty() @IsString() @MaxLength(120) title!: string;
  @ApiPropertyOptional({ enum: ['active', 'inactive'] })
  @IsOptional()
  @IsIn(['active', 'inactive'])
  status?: 'active' | 'inactive';
  @ApiProperty({ type: NotifyPrefsDto })
  @ValidateNested()
  @Type(() => NotifyPrefsDto)
  notify!: NotifyPrefsDto;
}

export class ListProvidersQueryDto extends PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() practiceId?: string;
}

export class ProviderDto {
  @ApiProperty() @IsString() practiceId!: string;
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiProperty({ example: '1497758544' })
  @Matches(/^\d{10}$/, { message: 'NPI must be 10 digits.' })
  npi!: string;
  @ApiProperty() @IsString() @MaxLength(120) title!: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PHONE) phone?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  providerType?: string;
}

export class PanelEntryPatchDto {
  @ApiPropertyOptional({ description: 'Cents' })
  @IsOptional()
  @IsInt()
  @Min(0)
  price?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() inPanel?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() defaultSelected?: boolean;
}

export class BundleDto {
  @ApiProperty({ type: [String], example: ['92517', '92518'] })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(10)
  @Matches(/^\d{5}$/, { each: true })
  whenCpts!: string[];
  @ApiProperty({ example: '92519' }) @Matches(/^\d{5}$/) billAsCpt!: string;
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiProperty({ description: 'Cents' }) @IsInt() @Min(0) price!: number;
}
