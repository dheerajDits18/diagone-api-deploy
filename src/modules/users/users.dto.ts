import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Required, RequiredIfSent } from '../../common/dto/required';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

const PHONE = /^[\d\s()+\-.]{7,20}$/;

/** L3: the licence someone needs to sign reports as the lab's specialist. */
export class LicenceDto {
  @ApiProperty({ enum: ['audiologist', 'physician'] })
  @IsIn(['audiologist', 'physician'])
  profession!: 'audiologist' | 'physician';
  @ApiProperty({ example: 'AUD-0000' })
  @Matches(/^[A-Za-z0-9][A-Za-z0-9 .\-/]{1,39}$/)
  number!: string;
  @ApiProperty({ example: 'TX' }) @Matches(/^[A-Z]{2}$/) state!: string;
  @ApiProperty({ example: '2028-06-30' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  expiresOn!: string;
}

const MISSING = {
  firstName: 'Enter the first name.',
  lastName: 'Enter the last name.',
  email: 'Enter the email.',
  roleKey: 'Choose a role.',
};

/** What may be left out both when it is made and when it is changed. */
export class UserFieldsDto {
  @ApiPropertyOptional() @IsOptional() @Matches(PHONE) phone?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(PHONE) officePhone?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  officeExt?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  state?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) city?: string;
  @ApiPropertyOptional({ type: [String], format: 'uuid' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  locationIds?: string[];
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all')
  primaryLocationId?: string;
  @ApiPropertyOptional({ enum: ['active', 'inactive'] })
  @IsOptional()
  @IsIn(['active', 'inactive'])
  status?: 'active' | 'inactive';
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all')
  technicianId?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all')
  practiceId?: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all')
  referringProviderId?: string;
  @ApiPropertyOptional({
    type: LicenceDto,
    nullable: true,
    description: 'Send null to remove it.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => LicenceDto)
  licence?: LicenceDto | null;
}

export class CreateUserDto extends UserFieldsDto {
  @Required(MISSING.firstName) @IsString() @MaxLength(80) firstName!: string;
  @Required(MISSING.lastName) @IsString() @MaxLength(80) lastName!: string;
  @Required(MISSING.email) @IsEmail() @MaxLength(254) email!: string;
  @Required(MISSING.roleKey, 'operations')
  @IsString()
  @MaxLength(60)
  roleKey!: string;
}

export class UpdateUserDto extends UserFieldsDto {
  @RequiredIfSent(MISSING.firstName)
  @IsString()
  @MaxLength(80)
  firstName?: string;
  @RequiredIfSent(MISSING.lastName)
  @IsString()
  @MaxLength(80)
  lastName?: string;
  @RequiredIfSent(MISSING.email) @IsEmail() @MaxLength(254) email?: string;
  @RequiredIfSent(MISSING.roleKey) @IsString() @MaxLength(60) roleKey?: string;
}

export class ListUsersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() roleKey?: string;
  @ApiPropertyOptional({ enum: ['active', 'inactive'] })
  @IsOptional()
  @IsIn(['active', 'inactive'])
  status?: string;
  @ApiPropertyOptional({
    description:
      'Only operator staff (roles not scoped to one practice). Default false: everyone.',
  })
  @IsOptional()
  @IsIn(['true', 'false'])
  staffOnly?: string;
}
