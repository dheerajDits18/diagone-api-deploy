import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../../common/auth-user';
import {
  CurrentUser,
  RequireAnyPermission,
  RequirePermissions,
} from '../../common/decorators';
import {
  PageQueryDto,
  PaginationQueryDto,
} from '../../common/dto/pagination.dto';
import { Paged } from '../../common/interceptors/response.interceptor';
import { activityMatches } from '../../core/audit-search';
import { AuditService } from '../../core/audit.service';
import { AuditEventEntity } from '../../database/entities';
import { OrderStore } from '../orders/services/order-store.service';

const CATEGORIES = [
  'order',
  'booking',
  'insurance',
  'testing',
  'signature',
  'report',
  'phi_access',
  'intake',
  'billing',
  'session',
  'admin',
  'access_refused',
];

class AuditQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: CATEGORIES })
  @IsOptional()
  @IsIn(CATEGORIES)
  category?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() entityId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() actorUserId?: string;
}

/** A screen the web app refused to open. Only its title: no record, no field values. */
class RefusedScreenDto {
  @ApiProperty({ example: 'Orders' })
  @IsString()
  @MaxLength(60)
  @Matches(/^[A-Za-z0-9 &'(),./-]+$/, {
    message: 'screen must be a screen title',
  })
  screen!: string;
}

@ApiTags('Audit')
@ApiBearerAuth()
@Controller()
export class AuditController {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly store: OrderStore,
    private readonly audit: AuditService,
  ) {}

  /**
   * Records that the web app refused the caller a screen (Fix 2). Open to every signed-in user, like
   * /auth/me: the point is that the caller lacks the screen's permission. The web app shows "recorded"
   * only after this succeeds.
   */
  @Post('audit/refusals')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Record a screen the web app refused the signed-in user.',
  })
  async refusedScreen(
    @CurrentUser() user: AuthUser,
    @Body() dto: RefusedScreenDto,
  ) {
    await this.audit.log(user, {
      category: 'access_refused',
      action: 'Access refused',
      detail: `${user.roleLabel} was refused the ${dto.screen.trim()} screen.`,
    });
    return { recorded: true };
  }

  @Get('audit')
  @RequirePermissions('audit:view')
  @ApiOperation({ summary: 'Append-only activity log, newest first.' })
  async list(@CurrentUser() user: AuthUser, @Query() q: AuditQueryDto) {
    // A company sees its own events; a Super Admin sees platform events (no company).
    const qb = this.ds.getRepository(AuditEventEntity).createQueryBuilder('e');
    if (user.companyId)
      qb.where('e.companyId = :company', { company: user.companyId });
    else qb.where('e.companyId IS NULL');
    if (q.category) qb.andWhere('e.category = :c', { c: q.category });
    if (q.entityId) qb.andWhere('e.entityId = :id', { id: q.entityId });
    if (q.actorUserId) qb.andWhere('e.actorUserId = :a', { a: q.actorUserId });
    if (q.q) {
      const match = activityMatches(q.q);
      qb.andWhere(match.sql, match.params);
    }
    const [rows, total] = await qb
      .orderBy('e.at', 'DESC')
      .skip(q.offset)
      .take(q.limit)
      .getManyAndCount();
    return new Paged(
      await this.audit.toDtos(rows, user.companyId),
      total,
      q.limit,
      q.offset,
    );
  }

  @Get('orders/:id/activity')
  @RequireAnyPermission(
    'order:view_all',
    'order:view_own_practice',
    'order:view_assigned',
  )
  @ApiOperation({
    summary: 'Activity for one order (PHI-access reads excluded).',
  })
  async orderActivity(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query() q: PageQueryDto,
  ) {
    await this.store.load(this.ds.manager, user, id);
    // Only the caller's company's events: another company's refused attempt on this ID stays theirs (Fix 2).
    const [rows, total] = await this.ds
      .getRepository(AuditEventEntity)
      .createQueryBuilder('e')
      .where('e.entityId = :id', { id })
      .andWhere('e.companyId IS NOT DISTINCT FROM :company', {
        company: user.companyId,
      })
      .andWhere("e.category <> 'phi_access'")
      .orderBy('e.at', 'DESC')
      .addOrderBy('e.id', 'DESC')
      .skip(q.offset)
      .take(q.limit)
      .getManyAndCount();
    return new Paged(
      await this.audit.toDtos(rows, user.companyId),
      total,
      q.limit,
      q.offset,
    );
  }
}
