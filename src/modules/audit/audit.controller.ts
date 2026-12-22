import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../../common/auth-user';
import { CurrentUser, RequireAnyPermission, RequirePermissions } from '../../common/decorators';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { Paged } from '../../common/interceptors/response.interceptor';
import { AuditService } from '../../core/audit.service';
import { AuditEventEntity } from '../../database/entities';
import { OrderStore } from '../orders/services/order-store.service';

const CATEGORIES = ['order', 'booking', 'insurance', 'testing', 'signature', 'report', 'phi_access', 'intake', 'billing', 'session', 'admin'];

class AuditQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: CATEGORIES }) @IsOptional() @IsIn(CATEGORIES) category?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() entityId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() actorUserId?: string;
}

@ApiTags('Audit')
@ApiBearerAuth()
@Controller()
export class AuditController {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly store: OrderStore,
  ) {}

  @Get('audit')
  @RequirePermissions('audit:view')
  @ApiOperation({ summary: 'Append-only activity log, newest first.' })
  async list(@CurrentUser() user: AuthUser, @Query() q: AuditQueryDto) {
    // A company sees its own events; a Super Admin sees platform events (no company).
    const qb = this.ds.getRepository(AuditEventEntity).createQueryBuilder('e');
    if (user.companyId) qb.where('e.companyId = :company', { company: user.companyId });
    else qb.where('e.companyId IS NULL');
    if (q.category) qb.andWhere('e.category = :c', { c: q.category });
    if (q.entityId) qb.andWhere('e.entityId = :id', { id: q.entityId });
    if (q.actorUserId) qb.andWhere('e.actorUserId = :a', { a: q.actorUserId });
    if (q.q) qb.andWhere('(e.action ILIKE :q OR e.detail ILIKE :q OR e.actorName ILIKE :q)', { q: `%${q.q}%` });
    const [rows, total] = await qb.orderBy('e.at', 'DESC').skip(q.offset).take(q.limit).getManyAndCount();
    return new Paged(rows.map(AuditService.toDto), total, q.limit, q.offset);
  }

  @Get('orders/:id/activity')
  @RequireAnyPermission('order:view_all', 'order:view_own_practice', 'order:view_assigned')
  @ApiOperation({ summary: 'Activity for one order (PHI-access reads excluded).' })
  async orderActivity(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.store.load(this.ds.manager, user, id);
    const rows = await this.ds.getRepository(AuditEventEntity).createQueryBuilder('e').where('e.entityId = :id', { id }).andWhere("e.category <> 'phi_access'").orderBy('e.at', 'DESC').take(500).getMany();
    return rows.map(AuditService.toDto);
  }
}
