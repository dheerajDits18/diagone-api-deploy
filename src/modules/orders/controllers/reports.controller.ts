import { Body, Controller, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../../common/auth-user';
import {
  CurrentUser,
  RequireAnyPermission,
  RequirePermissions,
  ResponseMessage,
} from '../../../common/decorators';
import {
  ClinicianDiagnosisDto,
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
  @RequireAnyPermission('report:diagnose', 'report:sign_lab')
  @ApiOperation({
    summary:
      "Save the report draft. The location's setting decides who may: the referring doctor or the lab's specialist.",
  })
  save(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: DiagnosisFormDto,
  ) {
    return this.reports.saveDraft(user, id, dto);
  }

  @Post('finalize')
  @RequireAnyPermission('report:diagnose', 'report:sign_lab')
  @HttpCode(200)
  @ResponseMessage('Report finalized and saved as a PDF.')
  @ApiOperation({
    summary:
      'Attest ("I have read and confirmed"), e-sign and finalize. A lab specialist needs a valid licence and may not sign a test they ran unless they are an audiologist.',
  })
  finalize(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: FinalizeReportDto,
  ) {
    return this.reports.finalize(user, id, dto);
  }

  @Post('send-back')
  @RequireAnyPermission('report:diagnose', 'report:sign_lab')
  @HttpCode(200)
  @ResponseMessage('Sent back to the technician.')
  @ApiOperation({
    summary:
      "Send performed tests back to the technician, before signing. Their result is cleared, and what was recorded is kept. The report's signer sends back: the referring doctor, or the lab's specialist (L5).",
  })
  sendBack(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: SendBackDto,
  ) {
    return this.reports.sendBack(user, id, dto);
  }

  @Post('diagnoses')
  @RequirePermissions('report:diagnose')
  @ResponseMessage('Diagnosis added.')
  @ApiOperation({
    summary:
      "The referring doctor adds their own diagnosis after the lab's specialist signed (L6). The signed report does not change.",
  })
  addDiagnosis(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ClinicianDiagnosisDto,
  ) {
    return this.reports.addClinicianDiagnosis(user, id, dto.text);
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
