import { Body, Controller, Get, Patch } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsBoolean, ValidateIf } from 'class-validator';
import type { AuthUser } from '../../common/auth-user';
import {
  CurrentUser,
  PlatformAdmin,
  RequirePermissions,
} from '../../common/decorators';
import type { PlatformFeatures } from '../../contracts/domain';
import { FeaturesService } from '../../core/features.service';

const sent = (_: unknown, value: unknown) => value !== undefined;

export class UpdateFeaturesDto implements Partial<PlatformFeatures> {
  @ApiPropertyOptional() @ValidateIf(sent) @IsBoolean() fax?: boolean;
  @ApiPropertyOptional() @ValidateIf(sent) @IsBoolean() invoice?: boolean;
}

/** Super Admin only. Everyone else gets 404 (SA6, SA14). */
@ApiTags('Super admin')
@ApiBearerAuth()
@PlatformAdmin()
@RequirePermissions('company:manage')
@Controller('admin/features')
export class FeaturesController {
  constructor(private readonly features: FeaturesService) {}

  @Get()
  @ApiOperation({ summary: 'Which unfinished screens are on.' })
  get() {
    return this.features.get();
  }

  @Patch()
  @ApiOperation({
    summary:
      'Show or hide the unfinished Fax and Invoice screens for every company. Fields left out do not change.',
  })
  update(@CurrentUser() user: AuthUser, @Body() dto: UpdateFeaturesDto) {
    return this.features.update(user, dto);
  }
}
