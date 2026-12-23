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
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../common/auth-user';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { WithMessage } from '../../common/interceptors/response.interceptor';
import { invitationMessage } from '../../core/email-messages';
import { CreateUserDto, ListUsersQueryDto, UserFieldsDto } from './users.dto';
import { UsersService } from './users.service';

@ApiTags('Users')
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
  @ApiOperation({
    summary:
      'Create a user with a portal role and a 72 h set-password link, emailed when email is set up. The message says whether it was.',
  })
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateUserDto) {
    const { user: created, invitation } = await this.users.create(user, dto);
    return new WithMessage(
      created,
      invitationMessage(
        'User created',
        invitation,
        'email is not set up yet, or sending failed.',
      ),
    );
  }

  @Patch('users/:id')
  @ApiOperation({
    summary:
      'Update profile, role (roleKey), groups, locations or status. Role changes and deactivation end the user’s sessions.',
  })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UserFieldsDto,
  ) {
    return this.users.update(user, id, dto);
  }

  @Post('users/:id/resend-invitation')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Create a new 72 h set-password link and email it when email is set up. `delivered` says whether it was emailed.',
  })
  async resend(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const invitation = await this.users.sendInvitation(user, id);
    return new WithMessage(
      invitation,
      invitationMessage(
        'Invitation link created',
        invitation,
        'email is not set up yet, or sending failed.',
      ),
    );
  }
}
