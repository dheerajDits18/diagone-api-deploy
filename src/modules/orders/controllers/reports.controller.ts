import { Body, Controller, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../../common/auth-user';
import {
  CurrentUser,
  RequirePermissions,
  ResponseMessage,
} from '../../../common/decorators';
import {
  DiagnosisFormDto,
  FinalizeReportDto,
  ResendDeliveryDto,
  SendBackDto,
} from '../dto/testing.dto';
import { ReportService } from '../services/report.service';

@ApiTags('Diagnosis & reports')
@ApiBearerAuth()
@Controller('orders/:id/report')
export class ReportsController {
  constructor(private readonly reports: ReportService) {}

  @Put()
  @RequirePermissions('report:diagnose')
  @ApiOperation({ summary: "Save the Doctor's diagnosis draft." })
  save(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: DiagnosisFormDto,
  ) {
    return this.reports.saveDraft(user, id, dto);
  }

  @Post('finalize')
  @RequirePermissions('report:diagnose')
  @HttpCode(200)
  @ResponseMessage('Report finalized and saved as a PDF.')
  @ApiOperation({
    summary:
      'Attest ("I have read and confirmed"), e-sign and finalize; queues email and fax delivery.',
  })
  finalize(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: FinalizeReportDto,
  ) {
    return this.reports.finalize(user, id, dto);
  }

  @Post('send-back')
  @RequirePermissions('report:diagnose')
  @HttpCode(200)
  @ResponseMessage('Sent back to the technician.')
  @ApiOperation({
    summary:
      'Send performed tests back to the technician, before signing. Their result is cleared, and what was recorded is kept.',
  })
  sendBack(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: SendBackDto,
  ) {
    return this.reports.sendBack(user, id, dto);
  }

  @Post('deliveries/:deliveryId/resend')
  @RequirePermissions('report:resend')
  @HttpCode(200)
  resend(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('deliveryId') deliveryId: string,
    @Body() dto: ResendDeliveryDto,
  ) {
    return this.reports.resend(user, id, deliveryId, dto.destination);
  }
}
