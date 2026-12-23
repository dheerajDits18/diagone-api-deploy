import { Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../common/auth-user';
import { WithMessage } from '../../common/interceptors/response.interceptor';
import { CurrentUser, Public, ResponseMessage } from '../../common/decorators';
import { clientIpOf, type ClientIpRequest } from '../../common/client-ip';
import { byIpAndEmail, byIpAndToken, byRefreshToken, SIGN_IN_IP_LIMIT } from '../../common/throttle';
import { AuthService } from './auth.service';
import { ChangePasswordDto, ForgotPasswordDto, LoginDto, LogoutDto, RefreshDto, ResetPasswordDto } from './auth.dto';

type Req_ = ClientIpRequest & { requestId?: string };
const meta = (req: Req_) => ({ ip: clientIpOf(req), userAgent: req.header('user-agent'), requestId: req.requestId });

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000, getTracker: byIpAndEmail }, ...SIGN_IN_IP_LIMIT })
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sign in with email and password. Returns access + refresh tokens and the session profile (user, role, permissions).' })
  login(@Body() dto: LoginDto, @Req() req: Req_) {
    return this.auth.login(dto.email, dto.password, meta(req));
  }

  @Public()
  // Per token: a few tries cover REFRESH_RACE retries, and junk tokens cannot use up anyone else's limit.
  @Throttle({ default: { limit: 10, ttl: 60_000, getTracker: byRefreshToken } })
  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Rotate the refresh token and get a new access token. A token rotated in the last 30 seconds answers REFRESH_RACE (retry with the newer token); reusing an older one signs out that session.',
  })
  refresh(@Body() dto: RefreshDto, @Req() req: Req_) {
    return this.auth.refresh(dto.refreshToken, meta(req));
  }

  @ApiBearerAuth()
  @Post('logout')
  @HttpCode(200)
  @ResponseMessage('Signed out.')
  @ApiOperation({ summary: 'Sign out this session only. Other devices stay signed in.' })
  async logout(@CurrentUser() user: AuthUser, @Body() dto: LogoutDto) {
    await this.auth.logout(user, dto?.refreshToken);
    return null;
  }

  @ApiBearerAuth()
  @Get('me')
  @ApiOperation({ summary: 'Current user, role definition (permissions, scope, home) and persona for the role switcher.' })
  me(@CurrentUser() user: AuthUser) {
    return this.auth.profile(user);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000, getTracker: byIpAndEmail }, ...SIGN_IN_IP_LIMIT })
  @Post('forgot-password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Emails a 60 min reset link if the email has an active account and email is set up. The answer is the same whether or not the account exists.' })
  forgot(@Body() dto: ForgotPasswordDto) {
    this.auth.requestPasswordReset(dto.email);
    // The message depends only on whether email is set up, never on the account, so it reveals nothing.
    return new WithMessage(
      null,
      this.auth.resetEmailEnabled
        ? 'If an account exists for that email, a reset link is on its way. It works once, for 60 minutes. Check your spam folder if it does not arrive.'
        : 'Reset emails are not set up yet, so no email was sent. Ask your administrator for a new sign-in link.',
    );
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000, getTracker: byIpAndToken }, ...SIGN_IN_IP_LIMIT })
  @Post('reset-password')
  @HttpCode(200)
  @ResponseMessage('Password set. Sign in with your new password.')
  @ApiOperation({ summary: 'Set a password from a reset or invitation link. A link works once; an expired or used one answers LINK_INVALID.' })
  async reset(@Body() dto: ResetPasswordDto) {
    await this.auth.resetPassword(dto.token, dto.newPassword);
    return null;
  }

  @ApiBearerAuth()
  // Checks the current password, so limit guessing per signed-in user.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('change-password')
  @HttpCode(200)
  @ResponseMessage('Password changed. Other devices were signed out.')
  @ApiOperation({ summary: 'Change the password. This session stays signed in with the new tokens returned; every other session is signed out.' })
  change(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto, @Req() req: Req_) {
    return this.auth.changePassword(user, dto.currentPassword, dto.newPassword, meta(req));
  }

  @ApiBearerAuth()
  @Post('impersonate/:userId')
  @HttpCode(200)
  @ApiOperation({ summary: 'Super Admin only, and never for a company user (D2): a 30-minute token to act as another platform account. Every action is audited.' })
  impersonate(@CurrentUser() user: AuthUser, @Param('userId') userId: string) {
    return this.auth.impersonate(user, userId);
  }
}
