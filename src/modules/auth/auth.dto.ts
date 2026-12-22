import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export const PASSWORD_RULE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{10,128}$/;
export const PASSWORD_MESSAGE = 'Password must be 10-128 characters with upper-case, lower-case and a number.';

export class LoginDto {
  @ApiProperty({ example: 'ana.torres@lakeside-ent.example' }) @IsEmail() @MaxLength(254) email!: string;
  @ApiProperty({ example: 'example-password' }) @IsString() @MinLength(1) @MaxLength(128) password!: string;
}

export class RefreshDto {
  @ApiProperty() @IsString() @MinLength(20) @MaxLength(200) refreshToken!: string;
}

export class LogoutDto {
  @ApiPropertyOptional({ description: "The session's refresh token. Without it, the session of the access token is signed out." })
  @IsOptional() @IsString() @MinLength(20) @MaxLength(200) refreshToken?: string;
}

export class ForgotPasswordDto {
  @ApiProperty() @IsEmail() @MaxLength(254) email!: string;
}

export class ResetPasswordDto {
  @ApiProperty() @IsString() @MinLength(20) @MaxLength(200) token!: string;
  @ApiProperty() @IsString() @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE }) newPassword!: string;
}

export class ChangePasswordDto {
  @ApiProperty() @IsString() @MaxLength(128) currentPassword!: string;
  @ApiProperty() @IsString() @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE }) newPassword!: string;
}
