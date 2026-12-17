import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../common/auth-user';
import { CurrentUser, RequireAnyPermission, RequirePermissions } from '../../common/decorators';
import { CreatePatientDto, ListPatientsQueryDto, UpdatePatientDto } from './patient.dto';
import { PatientsService } from './patients.service';

@ApiTags('Patients')
@ApiBearerAuth()
@Controller('patients')
export class PatientsController {
  constructor(private readonly patients: PatientsService) {}

  @Get()
  @RequireAnyPermission('order:view_all', 'order:view_own_practice', 'order:view_assigned')
  @ApiOperation({ summary: 'Patients in scope. Contact fields are masked for roles without phi:view_contact; identifiers without phi:reveal.' })
  list(@CurrentUser() user: AuthUser, @Query() q: ListPatientsQueryDto) {
    return this.patients.list(user, q);
  }

  @Get(':id')
  @RequireAnyPermission('order:view_all', 'order:view_own_practice', 'order:view_assigned')
  @ApiOperation({ summary: 'One patient. Audited as a PHI read.' })
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.patients.get(user, id);
  }

  @Post()
  @RequireAnyPermission('order:create', 'intake:manage')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreatePatientDto) {
    return this.patients.create(user, dto);
  }

  @Patch(':id')
  @RequirePermissions('phi:view_contact')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdatePatientDto) {
    return this.patients.update(user, id, dto);
  }
}
