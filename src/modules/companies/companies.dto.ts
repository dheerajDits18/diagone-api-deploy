import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDefined, IsEmail, IsIn, IsInt, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import type { CompanyStatus } from '../../contracts/domain';

export class CompanyOwnerDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(80) firstName!: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(80) lastName!: string;
  @ApiProperty({ example: 'owner@example.com' }) @IsEmail() @MaxLength(254) email!: string;
}

export class CreateCompanyDto {
  @ApiProperty({ example: 'Northwind Balance' }) @IsString() @MinLength(2) @MaxLength(160) name!: string;
  @ApiProperty({ type: CompanyOwnerDto }) @IsDefined() @ValidateNested() @Type(() => CompanyOwnerDto) owner!: CompanyOwnerDto;
}

export class UpdateCompanyDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(2) @MaxLength(160) name?: string;
  @ApiPropertyOptional({ enum: ['active', 'suspended'] }) @IsOptional() @IsIn(['active', 'suspended']) status?: CompanyStatus;
  @ApiProperty({ description: 'The version you read. A stale one is refused with VERSION_CONFLICT.' }) @IsInt() version!: number;
}

export class ListCompaniesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ['active', 'suspended'] }) @IsOptional() @IsIn(['active', 'suspended']) status?: CompanyStatus;
  @ApiPropertyOptional({ enum: ['pending', 'accepted', 'expired'] }) @IsOptional() @IsIn(['pending', 'accepted', 'expired']) invitation?: 'pending' | 'accepted' | 'expired';
}
