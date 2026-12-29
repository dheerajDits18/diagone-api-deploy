import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import type { AuthUser } from '../../common/auth-user';
import {
  CurrentUser,
  RequireAnyPermission,
  RequirePermissions,
} from '../../common/decorators';
import { PageQueryDto } from '../../common/dto/pagination.dto';
import { DOCUMENT_TYPES, uploadOptions } from '../../common/upload';
import type { DocumentKind } from '../../database/entities';
import {
  BundleDto,
  ContactDto,
  CreatePracticeDto,
  ListProvidersQueryDto,
  PanelEntryPatchDto,
  PracticeLocationDto,
  ProviderDto,
  UpdatePracticeDto,
} from './practice.dto';
import { PracticesService } from './practices.service';

const KINDS: DocumentKind[] = [
  'demographics',
  'insurance_card',
  'office_notes',
  'referral',
];
class KindDto {
  @ApiProperty({ enum: KINDS }) @IsIn(KINDS) kind!: DocumentKind;
}

@ApiTags('Practices')
@ApiBearerAuth()
@Controller()
export class PracticesController {
  constructor(private readonly practices: PracticesService) {}

  @Get('practices')
  @ApiOperation({
    summary:
      'Practices in scope (practice users see their own) with locations, panel, bundles, contacts and documents.',
  })
  list(@CurrentUser() user: AuthUser, @Query() q: PageQueryDto) {
    return this.practices.list(user, q);
  }

  @Get('practices/:id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.practices.get(user, id);
  }

  @Post('practices')
  @RequirePermissions('practice:admin')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreatePracticeDto) {
    return this.practices.create(user, dto);
  }

  @Patch('practices/:id')
  @RequireAnyPermission('practice:admin', 'practice:manage')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdatePracticeDto,
  ) {
    return this.practices.update(user, id, dto);
  }

  @Post('practices/:id/locations')
  @RequireAnyPermission('practice:admin', 'practice:manage')
  addLocation(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: PracticeLocationDto,
  ) {
    return this.practices.addLocation(user, id, dto);
  }

  @Post('practices/:id/contacts')
  @RequireAnyPermission('practice:admin', 'practice:manage')
  @ApiOperation({ summary: 'Add a contact, or update one when `id` is given.' })
  upsertContact(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ContactDto,
  ) {
    return this.practices.upsertContact(user, id, dto);
  }

  @Patch('practices/:id/panel/:testId')
  @RequirePermissions('practice:admin')
  updatePanel(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('testId') testId: string,
    @Body() dto: PanelEntryPatchDto,
  ) {
    return this.practices.updatePanelEntry(user, id, testId, dto);
  }

  @Post('practices/:id/bundles')
  @RequirePermissions('practice:admin')
  addBundle(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: BundleDto,
  ) {
    return this.practices.addBundle(user, id, dto);
  }

  @Delete('practices/:id/bundles/:bundleId')
  @RequirePermissions('practice:admin')
  removeBundle(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('bundleId') bundleId: string,
  ) {
    return this.practices.removeBundle(user, id, bundleId);
  }

  @Post('practices/:id/documents')
  @RequireAnyPermission('practice:admin', 'practice:manage')
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  @ApiConsumes('multipart/form-data')
  addDocument(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: KindDto,
    @UploadedFile(DOCUMENT_TYPES) file: Express.Multer.File,
  ) {
    return this.practices.addDocument(user, id, dto.kind, file);
  }

  @Get('providers')
  @ApiOperation({
    summary: 'Referring providers (practice users see their own practice).',
  })
  providers(@CurrentUser() user: AuthUser, @Query() q: ListProvidersQueryDto) {
    return this.practices.listProviders(user, q);
  }

  @Post('providers')
  @RequireAnyPermission('practice:admin', 'practice:manage')
  addProvider(@CurrentUser() user: AuthUser, @Body() dto: ProviderDto) {
    return this.practices.addProvider(user, dto);
  }
}
