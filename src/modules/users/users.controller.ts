import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ModulePermission } from '../../contracts/domain';
import type { AuthUser } from '../../common/auth-user';
import { CurrentUser, RequirePermissions, ResponseMessage } from '../../common/decorators';
import { CreateUserDto, GroupDto, GroupPermissionDto, ListUsersQueryDto, RoleMatrixDto, UserFieldsDto } from './users.dto';
import { UsersService } from './users.service';

@ApiTags('Users & groups')
@ApiBearerAuth()
@RequirePermissions('user:manage')
@Controller()
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('users')
  list(@CurrentUser() user: AuthUser, @Query() q: ListUsersQueryDto) {
    return this.users.list(user, q);
  }

  @Get('users/:id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.users.get(user, id);
  }

  @Post('users')
  @ApiOperation({ summary: 'Create a user with a portal role and a 72 h set-password link. No invitation email is sent yet.' })
  @ResponseMessage('User created. No invitation email was sent: email is not set up yet.')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateUserDto) {
    return this.users.create(user, dto);
  }

  @Patch('users/:id')
  @ApiOperation({ summary: 'Update profile, role (roleKey), groups, locations or status. Role changes and deactivation end the user’s sessions.' })
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UserFieldsDto) {
    return this.users.update(user, id, dto);
  }

  @Post('users/:id/resend-invitation')
  @HttpCode(200)
  @ApiOperation({ summary: 'Create a new 72 h set-password link. No email is sent yet: the reply says delivered=false.' })
  @ResponseMessage('Invitation link created. No email was sent: email is not set up yet.')
  resend(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.users.sendInvitation(user, id);
  }

  @Get('user-groups')
  groups(@CurrentUser() user: AuthUser) {
    return this.users.listGroups(user);
  }

  @Post('user-groups')
  createGroup(@CurrentUser() user: AuthUser, @Body() dto: GroupDto) {
    return this.users.upsertGroup(user, null, dto);
  }

  @Patch('user-groups/:id')
  updateGroup(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: GroupDto) {
    return this.users.upsertGroup(user, id, dto);
  }

  @Put('user-groups/:id/permissions')
  @ApiOperation({ summary: 'Set one data-permission category (Region, State, Practice, Location) for the group. Exclude wins over include.' })
  setGroupPermission(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: GroupPermissionDto) {
    return this.users.setGroupPermission(user, id, dto);
  }

  @Delete('user-groups/:id')
  @HttpCode(200)
  async deleteGroup(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.users.deleteGroup(user, id);
    return null;
  }

  @Get('role-matrix')
  @ApiOperation({ summary: 'Module CRUD matrix per job role (Users > Roles screen).' })
  roleMatrix(@CurrentUser() user: AuthUser) {
    return this.users.roleMatrix(user);
  }

  @Put('role-matrix/:roleName')
  setRoleMatrix(@CurrentUser() user: AuthUser, @Param('roleName') roleName: string, @Body() dto: RoleMatrixDto) {
    return this.users.setRoleMatrix(user, roleName, dto.modules as ModulePermission[]);
  }
}
