import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../common/auth-user';
import {
  CurrentUser,
  PlatformAdmin,
  RequirePermissions,
} from '../../common/decorators';
import {
  DiagoneLocationDto,
  ReportSignerDto,
  IcdCodeDto,
  LeaveDto,
  QuestionSetDto,
  SettingDto,
  SkillsDto,
  TestTypeDto,
  UpdateTestTypeDto,
} from './reference.dto';
import { ReferenceService } from './reference.service';

@ApiTags('Reference data')
@ApiBearerAuth()
@Controller()
export class ReferenceController {
  constructor(private readonly ref: ReferenceService) {}

  @Get('reference')
  @ApiOperation({
    summary:
      'Everything the app loads at start: test catalog, Diagone locations, technicians and leave, question sets, ICD-10 library, decline reasons, time windows, hold rules, holidays.',
  })
  bundle(@CurrentUser() user: AuthUser) {
    return this.ref.bundle(user);
  }

  @Post('reference/icd-codes')
  @RequirePermissions('report:diagnose')
  addIcd(@CurrentUser() user: AuthUser, @Body() dto: IcdCodeDto) {
    return this.ref.addIcd(user, dto);
  }

  @Post('tests')
  @PlatformAdmin()
  @RequirePermissions('catalog:manage')
  createTest(@CurrentUser() user: AuthUser, @Body() dto: TestTypeDto) {
    return this.ref.createTest(user, dto);
  }

  @Patch('tests/:id')
  @PlatformAdmin()
  @RequirePermissions('catalog:manage')
  updateTest(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTestTypeDto,
  ) {
    return this.ref.updateTest(user, id, dto);
  }

  @Post('question-sets')
  @PlatformAdmin()
  @RequirePermissions('catalog:manage')
  createQuestionSet(
    @CurrentUser() user: AuthUser,
    @Body() dto: QuestionSetDto,
  ) {
    return this.ref.createQuestionSet(user, dto);
  }

  @Post('diagone-locations')
  @RequirePermissions('practice:admin')
  createLocation(
    @CurrentUser() user: AuthUser,
    @Body() dto: DiagoneLocationDto,
  ) {
    return this.ref.createLocation(user, dto);
  }

  @Patch('diagone-locations/:id/report-signer')
  @RequirePermissions('practice:admin')
  @ApiOperation({
    summary:
      "Choose who signs this location's test reports: the referring doctor (default) or the lab's specialist (L1). Applies to results submitted from now on.",
  })
  setReportSigner(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReportSignerDto,
  ) {
    return this.ref.setReportSigner(user, id, dto.reportSigner);
  }

  @Put('technicians/:id/skills')
  @RequirePermissions('user:manage')
  setSkills(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: SkillsDto,
  ) {
    return this.ref.setSkills(user, id, dto.skills);
  }

  @Post('technicians/:id/leave')
  @RequirePermissions('booking:direct_book')
  addLeave(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: LeaveDto,
  ) {
    return this.ref.addLeave(user, id, dto.date, dto.reason);
  }

  @Delete('technicians/:id/leave/:date')
  @RequirePermissions('booking:direct_book')
  removeLeave(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('date') date: string,
  ) {
    return this.ref.removeLeave(user, id, date);
  }

  @Put('settings/:key')
  @PlatformAdmin()
  @RequirePermissions('catalog:manage')
  @ApiOperation({
    summary: 'Platform lists: holidays, declineReasons, cstOptions.',
  })
  setSetting(
    @CurrentUser() user: AuthUser,
    @Param('key') key: string,
    @Body() dto: SettingDto,
  ) {
    return this.ref.setSetting(user, key, dto.value);
  }
}
