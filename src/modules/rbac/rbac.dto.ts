import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { RoleKind, RoleScope } from '../../contracts/rbac';

export const ROLE_SCOPES: RoleScope[] = [
  'practice',
  'assigned',
  'location',
  'all',
];
/** Kinds a new role can have. Only the seeded Super Admin role is a platform role (SA11). */
export const NEW_ROLE_KINDS: RoleKind[] = ['operator', 'practice'];
const KEY_RULE = /^[a-z][a-z0-9_]{1,39}$/;
const PERMISSION_RULE = /^[a-z][a-z0-9_]{1,29}:[a-z][a-z0-9_]{1,39}$/;

export class CreateRoleDto {
  @ApiProperty({
    example: 'billing_clerk',
    description: 'Lower-case key, letters, digits and underscores.',
  })
  @Matches(KEY_RULE, {
    message:
      'key must be 2-40 lower-case letters, digits or underscores, starting with a letter.',
  })
  key!: string;
  @ApiProperty({ example: 'Billing clerk' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  label!: string;
  @ApiPropertyOptional({ example: 'Billing' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  shortLabel?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
  @ApiPropertyOptional({ example: 'dashboard' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  home?: string;
  @ApiProperty({
    enum: ROLE_SCOPES,
    description: 'Which records the role sees.',
  })
  @IsIn(ROLE_SCOPES)
  scope!: RoleScope;
  @ApiPropertyOptional({
    enum: NEW_ROLE_KINDS,
    description:
      'Who holds the role. Defaults to practice for a practice scope, otherwise operator.',
  })
  @IsOptional()
  @IsIn(NEW_ROLE_KINDS)
  kind?: RoleKind;
  @ApiProperty({
    type: [String],
    example: ['billing:manage', 'insurance:view'],
  })
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  permissions!: string[];
}

export class UpdateRoleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  label?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  shortLabel?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) home?: string;
  @ApiPropertyOptional({ enum: ROLE_SCOPES })
  @IsOptional()
  @IsIn(ROLE_SCOPES)
  scope?: RoleScope;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  permissions?: string[];
}

export class CloneRoleDto {
  @ApiProperty({
    example: 'senior_operations',
    description: 'Key of the new role.',
  })
  @Matches(KEY_RULE, {
    message:
      'key must be 2-40 lower-case letters, digits or underscores, starting with a letter.',
  })
  key!: string;
  @ApiPropertyOptional({
    example: 'Senior operations',
    description: 'Defaults to the source label plus "(copy)".',
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  label?: string;
}

export class SetRolePermissionsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  permissions!: string[];
}

export class CreatePermissionDto {
  @ApiProperty({
    example: 'reports:export',
    description: '`module:action`, lower-case.',
  })
  @Matches(PERMISSION_RULE, {
    message:
      'key must look like module:action (lower-case letters, digits, underscores).',
  })
  key!: string;
  @ApiProperty({ example: 'Reports' })
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  module!: string;
  @ApiProperty({ example: 'Export reports' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  label!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
  @ApiPropertyOptional({
    type: [String],
    description: 'Roles to grant the new permission to.',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  grantToRoles?: string[];
}

export class UpdatePermissionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  module?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  label?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class AssignRoleDto {
  @ApiProperty({ example: 'operations' }) @IsString() roleKey!: string;
}

export class BooleanFlagDto {
  @ApiProperty() @IsBoolean() value!: boolean;
}
