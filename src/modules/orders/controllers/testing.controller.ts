import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  Post,
  Put,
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
import type { AuthUser } from '../../../common/auth-user';
import { CurrentUser, RequirePermissions } from '../../../common/decorators';
import { WithMessage } from '../../../common/interceptors/response.interceptor';
import { PDF_ONLY, uploadOptions } from '../../../common/upload';
import {
  MedicalHistoryDto,
  SignaturesDto,
  TestOutcomeDto,
} from '../dto/testing.dto';
import { TestingService } from '../services/testing.service';

@ApiTags('Testing (technician)')
@ApiBearerAuth()
@RequirePermissions('testing:perform')
@Controller('orders/:id')
export class TestingController {
  constructor(private readonly testing: TestingService) {}

  @Post('start')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Check the patient in and start the session timer.',
  })
  start(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.testing.start(user, id);
  }

  @Post('no-show')
  @HttpCode(200)
  noShow(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.testing.noShow(user, id);
  }

  @Put('medical-history')
  @ApiOperation({
    summary: 'Save medical history answers (draft) and their signatures.',
  })
  medicalHistory(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: MedicalHistoryDto,
  ) {
    return this.testing.saveMedicalHistory(
      user,
      id,
      dto.response,
      dto.signatures,
    );
  }

  @Put('testing-signatures')
  @ApiOperation({
    summary:
      'Patient and technician signatures on the testing information (replaced until submit).',
  })
  testingSignatures(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: SignaturesDto,
  ) {
    return this.testing.saveTestingSignatures(user, id, dto.signatures);
  }

  @Post('tests/:orderTestId/outcome')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Mark a test performed, declined (with signed declination), skipped, or reset to pending.',
  })
  outcome(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('orderTestId') orderTestId: string,
    @Body() dto: TestOutcomeDto,
  ) {
    return this.testing.setOutcome(user, id, orderTestId, dto);
  }

  @Post('tests/:orderTestId/result-files')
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
    summary: 'Upload a result PDF for a performed test (PDF only, max 50 MB).',
  })
  addResult(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('orderTestId') orderTestId: string,
    @UploadedFile(PDF_ONLY) file: Express.Multer.File,
  ) {
    return this.testing.addResultFile(user, id, orderTestId, file);
  }

  @Delete('tests/:orderTestId/result-files/:fileId')
  removeResult(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('orderTestId') orderTestId: string,
    @Param('fileId') fileId: string,
  ) {
    return this.testing.removeResultFile(user, id, orderTestId, fileId);
  }

  @Post('skip-undone')
  @HttpCode(200)
  skipUndone(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.testing.skipUndone(user, id);
  }

  @Post('submit-results')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Submit the testing package: all tests resolved, PDFs uploaded, patient + technician signed. Locks signatures.',
  })
  async submit(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: Partial<SignaturesDto>,
  ) {
    const order = await this.testing.submitResults(user, id, dto?.signatures);
    // L1: the location decides who signs, so the message names that person.
    const signer =
      order.reportSigner === 'lab_specialist'
        ? "lab's specialist"
        : 'referring doctor';
    return new WithMessage(
      order,
      `Results submitted. The ${signer} can now read them and sign the report.`,
    );
  }
}
