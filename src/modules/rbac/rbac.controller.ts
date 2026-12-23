import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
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
  ResponseMessage,
} from '../../common/decorators';
import {
  CloneRoleDto,
  CreatePermissionDto,
  CreateRoleDto,
  SetRolePermissionsDto,
  UpdatePermissionDto,
  UpdateRoleDto,
} from './rbac.dto';
import { RbacService } from './rbac.service';

@ApiTags('Roles & permissions')
@ApiBearerAuth()
@Controller()
export class RbacController {
  constructor(private readonly rbac: RbacService) {}

  @Get('roles')
  @ApiOperation({
    summary:
      'The shared built-in roles plus the caller’s company’s own roles (all built-ins for a Super Admin), with permissions, scope, kind and user count. Any signed-in user can read.',
  })
  listRoles(@CurrentUser() user: AuthUser) {
    return this.rbac.listRoles(user.companyId);
  }

  @Get('roles/:key')
  getRole(@CurrentUser() user: AuthUser, @Param('key') key: string) {
    return this.rbac.getRole(user.companyId, key);
  }

  @Post('roles')
  @RequirePermissions('role:manage')
  @ResponseMessage('Role created.')
  createRole(@CurrentUser() user: AuthUser, @Body() dto: CreateRoleDto) {
    return this.rbac.createRole(user, user.companyId, dto);
  }

  @Post('roles/:key/clone')
  @RequirePermissions('role:manage')
  @ApiOperation({
    summary:
      'Copy a role (a built-in one included) into a new role of the caller’s company, to edit it there.',
  })
  @ResponseMessage('Role cloned.')
  cloneRole(
    @CurrentUser() user: AuthUser,
    @Param('key') key: string,
    @Body() dto: CloneRoleDto,
  ) {
    return this.rbac.cloneRole(user, user.companyId, key, dto);
  }

  @Patch('roles/:key')
  @RequirePermissions('role:manage')
  @ApiOperation({
    summary:
      'Edit one of the company’s own roles. Built-in roles change only through a Super Admin, for every company at once.',
  })
  @ResponseMessage('Role updated.')
  updateRole(
    @CurrentUser() user: AuthUser,
    @Param('key') key: string,
    @Body() dto: UpdateRoleDto,
  ) {
    return this.rbac.updateRole(user, user.companyId, key, dto);
  }

  @Put('roles/:key/permissions')
  @RequirePermissions('role:manage')
  @ApiOperation({ summary: 'Replace the full permission set of a role.' })
  setPermissions(
    @CurrentUser() user: AuthUser,
    @Param('key') key: string,
    @Body() dto: SetRolePermissionsDto,
  ) {
    return this.rbac.setRolePermissions(
      user,
      user.companyId,
      key,
      dto.permissions,
    );
  }

  @Delete('roles/:key')
  @RequirePermissions('role:manage')
  @HttpCode(200)
  @ResponseMessage('Role deleted.')
  async deleteRole(@CurrentUser() user: AuthUser, @Param('key') key: string) {
    await this.rbac.deleteRole(user, user.companyId, key);
    return null;
  }

  @Get('permissions')
  @ApiOperation({ summary: 'Permission catalog (built-in and custom).' })
  listPermissions() {
    return this.rbac.listPermissions();
  }

  @Post('permissions')
  @PlatformAdmin()
  @RequirePermissions('role:manage')
  @ApiOperation({
    summary: 'Create a custom permission key, optionally granting it to roles.',
  })
  @ResponseMessage('Permission created.')
  createPermission(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreatePermissionDto,
  ) {
    return this.rbac.createPermission(user, dto);
  }

  @Patch('permissions/:key')
  @PlatformAdmin()
  @RequirePermissions('role:manage')
  updatePermission(
    @CurrentUser() user: AuthUser,
    @Param('key') key: string,
    @Body() dto: UpdatePermissionDto,
  ) {
    return this.rbac.updatePermission(user, key, dto);
  }

  @Delete('permissions/:key')
  @PlatformAdmin()
  @RequirePermissions('role:manage')
  @HttpCode(200)
  @ResponseMessage('Permission deleted.')
  async deletePermission(
    @CurrentUser() user: AuthUser,
    @Param('key') key: string,
  ) {
    await this.rbac.deletePermission(user, key);
    return null;
  }
}

/** A chosen company's roles (the built-ins plus its own), for a Super Admin. The same rules as /roles; everyone else gets 404 (SA10). */
@ApiTags('Super admin')
@ApiBearerAuth()
@PlatformAdmin()
@RequirePermissions('role:manage')
@Controller('admin/companies/:companyId/roles')
export class CompanyRolesController {
  constructor(private readonly rbac: RbacService) {}

  @Get()
  async list(@Param('companyId') companyId: string) {
    return this.rbac.listRoles(await this.rbac.companySet(companyId));
  }

  @Get(':key')
  async get(@Param('companyId') companyId: string, @Param('key') key: string) {
    return this.rbac.getRole(await this.rbac.companySet(companyId), key);
  }

  @Post()
  @ResponseMessage('Role created.')
  async create(
    @CurrentUser() user: AuthUser,
    @Param('companyId') companyId: string,
    @Body() dto: CreateRoleDto,
  ) {
    return this.rbac.createRole(
      user,
      await this.rbac.companySet(companyId),
      dto,
    );
  }

  @Post(':key/clone')
  @ResponseMessage('Role cloned.')
  async clone(
    @CurrentUser() user: AuthUser,
    @Param('companyId') companyId: string,
    @Param('key') key: string,
    @Body() dto: CloneRoleDto,
  ) {
    return this.rbac.cloneRole(
      user,
      await this.rbac.companySet(companyId),
      key,
      dto,
    );
  }

  @Patch(':key')
  @ResponseMessage('Role updated.')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('companyId') companyId: string,
    @Param('key') key: string,
    @Body() dto: UpdateRoleDto,
  ) {
    return this.rbac.updateRole(
      user,
      await this.rbac.companySet(companyId),
      key,
      dto,
    );
  }

  @Put(':key/permissions')
  @ApiOperation({
    summary: 'Replace the full permission set of one of the company’s roles.',
  })
  async setPermissions(
    @CurrentUser() user: AuthUser,
    @Param('companyId') companyId: string,
    @Param('key') key: string,
    @Body() dto: SetRolePermissionsDto,
  ) {
    return this.rbac.setRolePermissions(
      user,
      await this.rbac.companySet(companyId),
      key,
      dto.permissions,
    );
  }

  @Delete(':key')
  @HttpCode(200)
  @ResponseMessage('Role deleted.')
  async remove(
    @CurrentUser() user: AuthUser,
    @Param('companyId') companyId: string,
    @Param('key') key: string,
  ) {
    await this.rbac.deleteRole(
      user,
      await this.rbac.companySet(companyId),
      key,
    );
    return null;
  }
}
