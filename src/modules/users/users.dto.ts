import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

const STAFF_ROLES = ['Admin', 'Operator', 'Technician', 'Doctor', 'Leader'];
const PHONE = /^[\d\s()+\-.]{7,20}$/;

export class UserFieldsDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) firstName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) lastName?: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() @MaxLength(254) email?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PHONE) phone?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PHONE) officePhone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) officeExt?: string;
  @ApiPropertyOptional({ description: 'Portal role key (drives permissions and data scope).', example: 'operations' }) @IsOptional() @IsString() @MaxLength(60) roleKey?: string;
  @ApiPropertyOptional({ enum: STAFF_ROLES, nullable: true, description: 'Diagone job role shown on the Users screen.' }) @IsOptional() @IsIn([...STAFF_ROLES, null]) role?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) title?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) groupIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) state?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) city?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) locationIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() primaryLocationId?: string;
  @ApiPropertyOptional({ enum: ['active', 'inactive'] }) @IsOptional() @IsIn(['active', 'inactive']) status?: 'active' | 'inactive';
  @ApiPropertyOptional() @IsOptional() @IsString() technicianId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() practiceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() referringProviderId?: string;
}

export class CreateUserDto extends UserFieldsDto {
  @ApiProperty() @IsString() @MaxLength(80) declare firstName: string;
  @ApiProperty() @IsString() @MaxLength(80) declare lastName: string;
  @ApiProperty() @IsEmail() @MaxLength(254) declare email: string;
  @ApiProperty({ example: 'operations' }) @IsString() @MaxLength(60) declare roleKey: string;
}

export class ListUsersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() roleKey?: string;
  @ApiPropertyOptional({ enum: ['active', 'inactive'] }) @IsOptional() @IsIn(['active', 'inactive']) status?: string;
  @ApiPropertyOptional({ description: 'Only Diagone staff (users with a job role). Default false: everyone.' }) @IsOptional() @IsIn(['true', 'false']) staffOnly?: string;
}

export class GroupPermissionDto {
  @ApiProperty({ enum: ['Region', 'State', 'Practice', 'Location'] }) @IsIn(['Region', 'State', 'Practice', 'Location']) category!: 'Region' | 'State' | 'Practice' | 'Location';
  @ApiProperty({ enum: ['include', 'exclude', 'all'] }) @IsIn(['include', 'exclude', 'all']) type!: 'include' | 'exclude' | 'all';
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) options!: string[];
}

export class GroupDto {
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiPropertyOptional({ type: [GroupPermissionDto] }) @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => GroupPermissionDto) permissions?: GroupPermissionDto[];
}

export class RoleMatrixDto {
  @ApiProperty({ description: 'ModulePermission[] for this job role', type: 'array', items: { type: 'object' } }) @IsArray() modules!: unknown[];
}
