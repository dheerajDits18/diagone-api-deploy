import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEmail, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min, ValidateNested } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { DATE_RE } from '../../common/utils/dates';

export class AddressDto {
  @ApiProperty() @IsString() @MaxLength(200) line1!: string;
  @ApiProperty() @IsString() @MaxLength(80) city!: string;
  @ApiProperty({ example: 'TX' }) @Matches(/^[A-Z]{2}$/, { message: 'state must be a two-letter USPS code.' }) state!: string;
  @ApiProperty({ example: '78704' }) @Matches(/^\d{5}(-\d{4})?$/, { message: 'zip must be a US ZIP code.' }) zip!: string;
}

export class InsurancePolicyDto {
  @ApiProperty() @IsString() @MaxLength(160) payer!: string;
  @ApiProperty() @IsString() @MaxLength(40) memberId!: string;
  @ApiProperty() @IsString() @MaxLength(40) groupNumber!: string;
  @ApiProperty() @IsString() @MaxLength(40) subscriber!: string;
}

export class CreatePatientDto {
  @ApiPropertyOptional({ description: 'Required for Diagone staff; practice users always add to their own practice.' }) @IsOptional() @IsString() practiceId?: string;
  @ApiProperty() @IsString() @MaxLength(80) firstName!: string;
  @ApiProperty() @IsString() @MaxLength(80) lastName!: string;
  @ApiProperty({ example: '1971-04-09' }) @Matches(DATE_RE) dob!: string;
  @ApiProperty({ enum: ['F', 'M', 'X'] }) @IsIn(['F', 'M', 'X']) sex!: 'F' | 'M' | 'X';
  @ApiProperty() @Matches(/^[\d\s()+\-.]{7,20}$/, { message: 'phone is not valid.' }) phone!: string;
  @ApiProperty() @IsEmail() @MaxLength(254) email!: string;
  @ApiProperty({ example: 'English' }) @IsString() @MaxLength(40) language!: string;
  @ApiProperty({ type: AddressDto }) @ValidateNested() @Type(() => AddressDto) address!: AddressDto;
  @ApiPropertyOptional({ type: InsurancePolicyDto, nullable: true }) @IsOptional() @ValidateNested() @Type(() => InsurancePolicyDto) insurance?: InsurancePolicyDto | null;
}

export class UpdatePatientDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) firstName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) lastName?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DATE_RE) dob?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['F', 'M', 'X']) sex?: 'F' | 'M' | 'X';
  @ApiPropertyOptional() @IsOptional() @Matches(/^[\d\s()+\-.]{7,20}$/) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) language?: string;
  @ApiPropertyOptional({ type: AddressDto }) @IsOptional() @ValidateNested() @Type(() => AddressDto) address?: AddressDto;
  @ApiPropertyOptional({ type: InsurancePolicyDto, nullable: true }) @IsOptional() @ValidateNested() @Type(() => InsurancePolicyDto) insurance?: InsurancePolicyDto | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) version?: number;
}

export class ListPatientsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() practiceId?: string;
}
