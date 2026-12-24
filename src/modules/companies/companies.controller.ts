import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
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
import {
  CurrentUser,
  PlatformAdmin,
  RequirePermissions,
} from '../../common/decorators';
import { WithMessage } from '../../common/interceptors/response.interceptor';
import { invitationMessage } from '../../core/email-messages';
import {
  CreateCompanyDto,
  ListCompaniesQueryDto,
  UpdateCompanyDto,
} from './companies.dto';
import { CompaniesService } from './companies.service';

const LOGO_TYPES = new FileTypePipe(['image/png', 'image/jpeg']);

/** Super Admin only. Everyone else gets 404 (SA6). */
@ApiTags('Super admin')
@ApiBearerAuth()
@PlatformAdmin()
@RequirePermissions('company:manage')
@Controller('admin')
export class CompaniesController {
  constructor(private readonly companies: CompaniesService) {}

  @Get('overview')
  @ApiOperation({
    summary:
      'Dashboard figures: companies by status, pending owner invitations, latest platform events. No patient data.',
  })
  overview() {
    return this.companies.overview();
  }

  @Get('companies')
  list(@Query() q: ListCompaniesQueryDto) {
    return this.companies.list(q);
  }

  @Post('companies')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Create a company, its roles and its owner. Emails the owner a 72 h set-password link when email is set up, and returns the link once either way.',
  })
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateCompanyDto) {
    const result = await this.companies.create(user, dto);
    return new WithMessage(
      result,
      invitationMessage(
        'Company created',
        result.invitation,
        'pass the link to the owner yourself.',
      ),
    );
  }

  @Get('companies/:id')
  get(@Param('id') id: string) {
    return this.companies.get(id);
  }

  @Patch('companies/:id')
  @ApiOperation({
    summary:
      'Rename, suspend or reactivate. Suspending ends every session of the company’s users.',
  })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateCompanyDto,
  ) {
    return this.companies.update(user, id, dto);
  }

  @Post('companies/:id/owner/invitation')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'A new 72 h set-password link for an owner who has not set a password. Earlier links stop working. Emailed when email is set up; returned once either way.',
  })
  async inviteOwner(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const invitation = await this.companies.inviteOwner(user, id);
    return new WithMessage(
      invitation,
      invitationMessage(
        'Invitation link created',
        invitation,
        'pass the link to the owner yourself.',
      ),
    );
  }

  @Put('companies/:id/logo')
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
      'Set the report letterhead logo (PNG or JPEG, checked by content, up to 1 MB).',
  })
  setLogo(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @UploadedFile(LOGO_TYPES) file: Express.Multer.File,
  ) {
    return this.companies.setLogo(user, id, file);
  }

  @Delete('companies/:id/logo')
  removeLogo(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.companies.removeLogo(user, id);
  }

  @Get('companies/:id/logo')
  @ApiOperation({ summary: 'The letterhead logo image. 404 when none is set.' })
  async logo(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.companies.logo(id);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(f.data);
  }
}
