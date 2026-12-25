import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Put,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { FileTypePipe, uploadOptions } from '../../common/upload';
import type { AuthUser } from '../../common/auth-user';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { UpdateCompanyProfileDto } from './companies.dto';
import { CompaniesService } from './companies.service';

const LOGO_TYPES = new FileTypePipe(['image/png', 'image/jpeg']);

/**
 * The signed-in user's own company: its logo and contact details, which head its reports (SA13).
 * Always the caller's company, never one named in the request. A Super Admin has none: 404.
 */
@ApiTags('Company profile')
@ApiBearerAuth()
@RequirePermissions('company:profile')
@Controller('company')
export class CompanyProfileController {
  constructor(private readonly companies: CompaniesService) {}

  @Get()
  @ApiOperation({
    summary:
      "Your company's profile: name, contact details and whether a logo is set.",
  })
  get(@CurrentUser() user: AuthUser) {
    return this.companies.ownProfile(user);
  }

  @Patch()
  @ApiOperation({
    summary:
      'Change the contact details on your reports. The name and status are changed only by a Super Admin.',
  })
  update(@CurrentUser() user: AuthUser, @Body() dto: UpdateCompanyProfileDto) {
    return this.companies.updateOwnProfile(user, dto);
  }

  @Put('logo')
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({
    summary:
      'Set your report logo (PNG or JPEG, checked by content, up to 1 MB).',
  })
  setLogo(
    @CurrentUser() user: AuthUser,
    @UploadedFile(LOGO_TYPES) file: Express.Multer.File,
  ) {
    return this.companies.setOwnLogo(user, file);
  }

  @Delete('logo')
  @ApiOperation({ summary: 'Remove your report logo.' })
  removeLogo(@CurrentUser() user: AuthUser) {
    return this.companies.removeOwnLogo(user);
  }

  @Get('logo')
  @ApiOperation({ summary: 'Your logo image. 404 when none is set.' })
  async logo(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.companies.ownLogo(user);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(f.data);
  }
}
