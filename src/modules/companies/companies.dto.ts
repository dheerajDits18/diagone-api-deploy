import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDefined,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import type { CompanyStatus } from '../../contracts/domain';

export class CompanyOwnerDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(80) firstName!: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(80) lastName!: string;
  @ApiProperty({ example: 'owner@example.com' })
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

const PHONE = /^[0-9()+\-. ]*(?:(?:x|ext\.?) ?[0-9]+)?$/i;

/** Report letterhead contact details. Each is optional; an empty string clears it. */
export class CompanyContactDto {
  @ApiPropertyOptional({ example: '(512) 555-0100' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(PHONE, {
    message: 'phone may hold digits, spaces and ( ) + - . only',
  })
  phone?: string;
  @ApiPropertyOptional({ example: '(512) 555-0101' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(PHONE, { message: 'fax may hold digits, spaces and ( ) + - . only' })
  fax?: string;
  @ApiPropertyOptional({ example: 'support@example.com' })
  @IsOptional()
  @ValidateIf((_, v) => v !== '')
  @IsEmail()
  @MaxLength(254)
  email?: string;
  @ApiPropertyOptional({ example: 'www.example.com' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string;
}

export class CreateCompanyDto extends CompanyContactDto {
  @ApiProperty({ example: 'Northwind Balance' })
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name!: string;
  @ApiProperty({ type: CompanyOwnerDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => CompanyOwnerDto)
  owner!: CompanyOwnerDto;
}

export class UpdateCompanyDto extends CompanyContactDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name?: string;
  @ApiPropertyOptional({ enum: ['active', 'suspended'] })
  @IsOptional()
  @IsIn(['active', 'suspended'])
  status?: CompanyStatus;
  @ApiProperty({
    description:
      'The version you read. A stale one is refused with VERSION_CONFLICT.',
  })
  @IsInt()
  version!: number;
}

/** A company edits its own contact details. Name and status are a Super Admin's (SA6), so they are refused here. */
export class UpdateCompanyProfileDto extends CompanyContactDto {
  @ApiProperty({
    description:
      'The version you read. A stale one is refused with VERSION_CONFLICT.',
  })
  @IsInt()
  version!: number;
}

export class ListCompaniesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ['active', 'suspended'] })
  @IsOptional()
  @IsIn(['active', 'suspended'])
  status?: CompanyStatus;
  @ApiPropertyOptional({ enum: ['pending', 'accepted', 'expired'] })
  @IsOptional()
  @IsIn(['pending', 'accepted', 'expired'])
  invitation?: 'pending' | 'accepted' | 'expired';
}
