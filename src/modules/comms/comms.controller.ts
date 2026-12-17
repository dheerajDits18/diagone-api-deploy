import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import type { AuthUser } from '../../common/auth-user';
import { CurrentUser } from '../../common/decorators';
import { CommsService } from './comms.service';

class TaskPatchDto {
  @ApiPropertyOptional({ description: 'Omit to toggle.' }) @IsOptional() @IsBoolean() done?: boolean;
}
class MessageDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(4000) body!: string;
}
class StartThreadDto {
  @ApiProperty() @IsString() @MaxLength(200) subject!: string;
  @ApiProperty() @IsString() @MaxLength(160) counterpart!: string;
  @ApiProperty({ enum: ['practice', 'patient', 'team'] }) @IsIn(['practice', 'patient', 'team']) counterpartKind!: 'practice' | 'patient' | 'team';
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(4000) body!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() orderId?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) audience?: string[];
}

@ApiTags('Notifications, tasks & messages')
@ApiBearerAuth()
@Controller()
export class CommsController {
  constructor(private readonly comms: CommsService) {}

  @Get('notifications')
  notifications(@CurrentUser() user: AuthUser, @Query('limit') limit?: string) {
    return this.comms.notifications(user, limit ? Number(limit) || 50 : 50);
  }

  @Post('notifications/:id/read')
  @HttpCode(200)
  async read(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.comms.markRead(user, id);
    return null;
  }

  @Post('notifications/read-all')
  @HttpCode(200)
  readAll(@CurrentUser() user: AuthUser) {
    return this.comms.markAllRead(user);
  }

  @Get('tasks')
  tasks(@CurrentUser() user: AuthUser, @Query('open') open?: string) {
    return this.comms.tasks(user, open !== 'true');
  }

  @Patch('tasks/:id')
  task(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: TaskPatchDto) {
    return this.comms.setTaskDone(user, id, dto.done);
  }

  @Get('threads')
  threads(@CurrentUser() user: AuthUser) {
    return this.comms.threads(user);
  }

  @Get('threads/:id')
  thread(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.comms.thread(user, id);
  }

  @Post('threads')
  start(@CurrentUser() user: AuthUser, @Body() dto: StartThreadDto) {
    return this.comms.start(user, dto);
  }

  @Post('threads/:id/messages')
  send(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: MessageDto) {
    return this.comms.send(user, id, dto.body);
  }

  @Post('threads/:id/read')
  @HttpCode(200)
  async markRead(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.comms.markThreadRead(user, id);
    return null;
  }
}
