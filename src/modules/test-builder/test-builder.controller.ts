import {
  Body,
  Controller,
  Get,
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
import type { AuthUser } from '../../common/auth-user';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { PageQueryDto } from '../../common/dto/pagination.dto';
import { FileTypePipe, uploadOptions } from '../../common/upload';
import { CompanyFormsService } from './company-forms.service';
import { CompanyTestsService } from './company-tests.service';
import { ReportImagesService } from './report-images.service';
import { ReportPreviewService } from './report-preview.service';
import {
  AvailabilityDto,
  DraftSeenDto,
  NewTestDto,
  ReportSettingsDto,
  SaveHistoryDraftDto,
  SaveTestDraftDto,
  TestContentDto,
  TurnTestDto,
} from './test-builder.dto';

const IMAGE_TYPES = new FileTypePipe(['image/png', 'image/jpeg']);

/**
 * The test builder (TB4). Always the caller's own company, never one named in the request. A Super
 * Admin has none and does not hold "Manage tests".
 */
@ApiTags('Test builder')
@ApiBearerAuth()
@RequirePermissions('test:manage')
@Controller('company')
export class TestBuilderController {
  constructor(
    private readonly tests: CompanyTestsService,
    private readonly forms: CompanyFormsService,
    private readonly preview: ReportPreviewService,
    private readonly images: ReportImagesService,
  ) {}

  @Get('tests')
  @ApiOperation({
    summary: "Your company's tests: Diagone's standard ones and your own.",
  })
  list(@CurrentUser() user: AuthUser, @Query() q: PageQueryDto) {
    return this.tests.list(user, q);
  }

  @Post('tests')
  @ApiOperation({ summary: 'Add your own test. It starts as a draft.' })
  create(@CurrentUser() user: AuthUser, @Body() dto: NewTestDto) {
    return this.tests.create(user, dto);
  }

  @Get('tests/:id')
  @ApiOperation({
    summary: 'One test with its draft, published versions and availability.',
  })
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tests.get(user, id);
  }

  @Patch('tests/:id')
  @ApiOperation({ summary: 'Turn a test on or off for new orders.' })
  turn(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: TurnTestDto,
  ) {
    return this.tests.turn(user, id, dto.isOn);
  }

  @Put('tests/:id/draft')
  @ApiOperation({
    summary:
      'Save the draft. An unfinished draft is saved too; `draft.problems` lists what stops it from being published.',
  })
  saveDraft(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: SaveTestDraftDto,
  ) {
    return this.tests.saveDraft(user, id, dto);
  }

  @Post('tests/:id/publish')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Publish the draft as a new version for new orders. It can never be changed after that.',
  })
  publish(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: DraftSeenDto,
  ) {
    return this.tests.publish(user, id, dto.savedAt);
  }

  @Post('tests/:id/report-preview')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'The report as a PDF with made-up data, for the content sent. Nothing is saved, and an unfinished draft is fine.',
  })
  async reportPreview(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: TestContentDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const data = await this.preview.build(user, id, dto);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      'inline; filename="Sample_report.pdf"',
    );
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(data);
  }

  @Post('report-images')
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
      'Upload an image for a report template (PNG or JPEG, checked by content, up to 1 MB). Returns its id.',
  })
  addImage(
    @CurrentUser() user: AuthUser,
    @UploadedFile(IMAGE_TYPES) file: Express.Multer.File,
  ) {
    return this.images.add(user, file);
  }

  @Get('report-images/:id')
  @ApiOperation({ summary: 'One of your report images.' })
  async image(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.images.get(user, id);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(f.data);
  }

  @Put('tests/:id/availability')
  @ApiOperation({
    summary:
      'Set the clinics that may order the test, each with its price, and the technicians who perform it. Replaces both lists.',
  })
  setAvailability(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: AvailabilityDto,
  ) {
    return this.tests.setAvailability(user, id, dto);
  }

  @Get('history-questions')
  @ApiOperation({
    summary: "Your company's medical history questions, and who uses each.",
  })
  history(@CurrentUser() user: AuthUser) {
    return this.forms.history(user);
  }

  @Put('history-questions/draft')
  saveHistory(@CurrentUser() user: AuthUser, @Body() dto: SaveHistoryDraftDto) {
    return this.forms.saveHistory(user, dto);
  }

  @Post('history-questions/publish')
  @HttpCode(200)
  publishHistory(@CurrentUser() user: AuthUser, @Body() dto: DraftSeenDto) {
    return this.forms.publishHistory(user, dto.savedAt);
  }

  @Get('report-settings')
  reportSettings(@CurrentUser() user: AuthUser) {
    return this.forms.reportSettings(user);
  }

  @Patch('report-settings')
  @ApiOperation({ summary: 'Turn the CST section on or off for new orders.' })
  setReportSettings(
    @CurrentUser() user: AuthUser,
    @Body() dto: ReportSettingsDto,
  ) {
    return this.forms.setReportSettings(user, dto);
  }
}
