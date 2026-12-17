import { Body, Controller, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import type { AuthUser } from '../../common/auth-user';
import { CurrentUser, RequireAnyPermission, RequirePermissions } from '../../common/decorators';
import { DATE_RE } from '../../common/utils/dates';
import { OrderStore } from '../orders/services/order-store.service';
import { BillingService } from './billing.service';

class GenerateInvoiceDto {
  @ApiProperty() @IsString() practiceId!: string;
  @ApiProperty() @Matches(DATE_RE) periodStart!: string;
  @ApiProperty() @Matches(DATE_RE) periodEnd!: string;
}

class InvoiceStatusDto {
  @ApiProperty({ enum: ['issued', 'settled_offline', 'void'] }) @IsIn(['issued', 'settled_offline', 'void']) status!: 'issued' | 'settled_offline' | 'void';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

@ApiTags('Billing')
@ApiBearerAuth()
@Controller()
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly store: OrderStore,
  ) {}

  @Get('invoices')
  @RequirePermissions('billing:manage')
  list(@Query('practiceId') practiceId?: string) {
    return this.billing.list(practiceId);
  }

  @Get('invoices/:id')
  @RequirePermissions('billing:manage')
  get(@Param('id') id: string) {
    return this.billing.get(id);
  }

  @Post('invoices')
  @RequirePermissions('billing:manage')
  @ApiOperation({ summary: 'Generate a draft invoice for a practice and period from performed, un-invoiced tests.' })
  generate(@CurrentUser() user: AuthUser, @Body() dto: GenerateInvoiceDto) {
    return this.billing.generate(user, dto.practiceId, dto.periodStart, dto.periodEnd);
  }

  @Patch('invoices/:id/status')
  @RequirePermissions('billing:manage')
  @ApiOperation({ summary: 'draft → issued → settled_offline, or void.' })
  setStatus(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: InvoiceStatusDto) {
    return this.billing.setStatus(user, id, dto.status, dto.note);
  }

  @Get('invoices/:id/export')
  @RequirePermissions('billing:manage')
  @ApiOperation({ summary: 'CSV export (raw CSV file, not wrapped in the JSON envelope).' })
  async export(@Param('id') id: string, @Res() res: Response) {
    const csv = await this.billing.exportCsv(id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${id}.csv"`);
    res.send(csv);
  }

  @Get('orders/:id/superbill')
  @RequireAnyPermission('billing:manage', 'testing:perform', 'results:view')
  superbill(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.billing.superbill(user, this.store, id);
  }
}
