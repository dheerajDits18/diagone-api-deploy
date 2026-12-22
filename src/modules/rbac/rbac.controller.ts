import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../common/auth-user';
import { CurrentUser, RequirePermissions, ResponseMessage } from '../../common/decorators';
import { CreatePermissionDto, CreateRoleDto, SetRolePermissionsDto, UpdatePermissionDto, UpdateRoleDto } from './rbac.dto';
import { RbacService } from './rbac.service';

@ApiTags('Roles & permissions')
@ApiBearerAuth()
@Controller()
export class RbacController {
  constructor(private readonly rbac: RbacService) {}

  @Get('roles')
  @ApiOperation({ summary: 'Roles of the caller’s company (role templates for a Super Admin), with permissions, scope and user count. Any signed-in user can read.' })
  listRoles(@CurrentUser() user: AuthUser) {
    return this.rbac.listRoles(user);
  }

  @Get('roles/:key')
  getRole(@CurrentUser() user: AuthUser, @Param('key') key: string) {
    return this.rbac.getRole(user, key);
  }

  @Post('roles')
  @RequirePermissions('role:manage')
  @ResponseMessage('Role created.')
  createRole(@CurrentUser() user: AuthUser, @Body() dto: CreateRoleDto) {
    return this.rbac.createRole(user, dto);
  }

  @Patch('roles/:key')
  @RequirePermissions('role:manage')
  @ResponseMessage('Role updated.')
  updateRole(@CurrentUser() user: AuthUser, @Param('key') key: string, @Body() dto: UpdateRoleDto) {
    return this.rbac.updateRole(user, key, dto);
  }

  @Put('roles/:key/permissions')
  @RequirePermissions('role:manage')
  @ApiOperation({ summary: 'Replace the full permission set of a role.' })
  setPermissions(@CurrentUser() user: AuthUser, @Param('key') key: string, @Body() dto: SetRolePermissionsDto) {
    return this.rbac.setRolePermissions(user, key, dto.permissions);
  }

  @Delete('roles/:key')
  @RequirePermissions('role:manage')
  @HttpCode(200)
  @ResponseMessage('Role deleted.')
  async deleteRole(@CurrentUser() user: AuthUser, @Param('key') key: string) {
    await this.rbac.deleteRole(user, key);
    return null;
  }

  @Get('permissions')
  @ApiOperation({ summary: 'Permission catalog (built-in and custom).' })
  listPermissions() {
    return this.rbac.listPermissions();
  }

  @Post('permissions')
  @RequirePermissions('role:manage')
  @ApiOperation({ summary: 'Create a custom permission key, optionally granting it to roles.' })
  @ResponseMessage('Permission created.')
  createPermission(@CurrentUser() user: AuthUser, @Body() dto: CreatePermissionDto) {
    return this.rbac.createPermission(user, dto);
  }

  @Patch('permissions/:key')
  @RequirePermissions('role:manage')
  updatePermission(@CurrentUser() user: AuthUser, @Param('key') key: string, @Body() dto: UpdatePermissionDto) {
    return this.rbac.updatePermission(user, key, dto);
  }

  @Delete('permissions/:key')
  @RequirePermissions('role:manage')
  @HttpCode(200)
  @ResponseMessage('Permission deleted.')
  async deletePermission(@CurrentUser() user: AuthUser, @Param('key') key: string) {
    await this.rbac.deletePermission(user, key);
    return null;
  }
}
