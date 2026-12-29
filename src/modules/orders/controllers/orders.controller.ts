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
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthUser } from '../../../common/auth-user';
import {
  CurrentUser,
  RequireAnyPermission,
  RequirePermissions,
  ResponseMessage,
} from '../../../common/decorators';
import {
  DOCUMENT_TYPES,
  sniffContentType,
  uploadOptions,
} from '../../../common/upload';
import type { PreparationHow } from '../../../contracts/domain';
import type { DocumentKind } from '../../../database/entities';
import { VALUES } from '../../../database/entities/columns';
import { FlagDto, ReasonDto } from '../dto/common.dto';
import {
  CreateOrderDto,
  InsuranceDetailsDto,
  ListOrdersQueryDto,
  OrderNoteDto,
  TestInsuranceDto,
  UpdateOrderDto,
} from '../dto/order.dto';
import { PreparationService } from '../services/preparation.service';
import { OrdersService } from '../services/orders.service';

const KINDS: DocumentKind[] = [
  'demographics',
  'insurance_card',
  'hearing_test',
  'office_notes',
  'referral',
];
class DocumentKindDto {
  @ApiProperty({ enum: KINDS }) @IsIn(KINDS) kind!: DocumentKind;
}
class PreparationHowDto {
  @ApiProperty({ enum: VALUES.preparationHow })
  @IsIn(VALUES.preparationHow)
  how!: PreparationHow;
}

const VIEW_ORDERS = [
  'order:view_all',
  'order:view_own_practice',
  'order:view_assigned',
] as const;

@ApiTags('Orders')
@ApiBearerAuth()
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly preparation: PreparationService,
  ) {}

  @Get()
  @RequireAnyPermission(...VIEW_ORDERS)
  @ApiOperation({
    summary:
      'Orders in the caller’s scope (practice, assigned sessions, locations or all), newest first.',
  })
  list(@CurrentUser() user: AuthUser, @Query() q: ListOrdersQueryDto) {
    return this.orders.list(user, q);
  }

  @Get(':id')
  @RequireAnyPermission(...VIEW_ORDERS)
  @ApiOperation({
    summary:
      'One order with tests, booking, documents, signatures and report. Audited as a PHI read.',
  })
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.orders.get(user, id);
  }

  @Post()
  @RequirePermissions('order:create')
  @ApiOperation({
    summary:
      'Create a portal order draft (set submit=true to submit and place the hold at once).',
  })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateOrderDto) {
    return this.orders.create(user, dto);
  }

  @Patch(':id')
  @RequireAnyPermission('order:create', 'intake:manage', 'booking:confirm')
  @ApiOperation({
    summary:
      'Edit an order. Practice users can edit drafts and orders awaiting information; operations can edit open orders.',
  })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateOrderDto,
  ) {
    return this.orders.update(user, id, dto);
  }

  @Post(':id/submit')
  @RequirePermissions('order:create')
  @HttpCode(200)
  @ResponseMessage(
    'Order submitted. The window is held while insurance is verified.',
  )
  submit(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.orders.submit(user, id);
  }

  @Post(':id/cancel')
  @RequireAnyPermission('order:cancel', 'order:create')
  @HttpCode(200)
  @ResponseMessage('Order cancelled.')
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.orders.cancel(user, id, dto.reason);
  }

  @Post(':id/notes')
  @RequireAnyPermission(...VIEW_ORDERS)
  addNote(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: OrderNoteDto,
  ) {
    return this.orders.addNote(user, id, dto);
  }

  @Post(':id/documents')
  @RequireAnyPermission('order:create', 'intake:manage', 'testing:perform')
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'kind'],
      properties: {
        file: { type: 'string', format: 'binary' },
        kind: { type: 'string', enum: KINDS },
      },
    },
  })
  @ApiOperation({
    summary: 'Upload a PDF, PNG or JPEG document to the order (max 50 MB).',
  })
  addDocument(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: DocumentKindDto,
    @UploadedFile(DOCUMENT_TYPES) file: Express.Multer.File,
  ) {
    return this.orders.addDocument(user, id, dto.kind, file);
  }

  @Get(':id/documents/:docId/download')
  @RequireAnyPermission(...VIEW_ORDERS)
  async download(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('docId') docId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.orders.downloadDocument(user, id, docId);
    res.setHeader('Content-Type', sniffContentType(f.data));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(f.fileName)}"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(f.data);
  }

  @Get(':id/preparation-sheet')
  @RequireAnyPermission(...VIEW_ORDERS)
  @ApiOperation({
    summary:
      "The patient's preparation sheet as a PDF, on the order's own test versions. Before the visit only.",
  })
  async preparationSheet(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.preparation.sheet(user, id);
    res.setHeader('Content-Type', 'application/pdf');
    // Opens in the browser, to print from there.
    res.setHeader('Content-Disposition', `inline; filename="${f.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(f.data);
  }

  @Post(':id/preparation-given')
  @RequirePermissions('order:create')
  @HttpCode(200)
  @ResponseMessage('Marked as given.')
  @ApiOperation({
    summary:
      'Record that the patient got the preparation instructions, and how. Nothing is sent. Cleared when the visit moves or its tests change.',
  })
  markPreparationGiven(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: PreparationHowDto,
  ) {
    return this.preparation.markGiven(user, id, dto.how);
  }

  @Get(':id/tests/:orderTestId/result-files/:fileId/download')
  @RequireAnyPermission(...VIEW_ORDERS)
  @ApiOperation({
    summary:
      'Download a result PDF. Same access check and audit entry as order documents.',
  })
  async downloadResult(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('orderTestId') orderTestId: string,
    @Param('fileId') fileId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.orders.downloadResultFile(
      user,
      id,
      orderTestId,
      fileId,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(f.fileName)}"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(f.data);
  }

  @Delete(':id/documents/:docId')
  @RequireAnyPermission('order:create', 'intake:manage')
  removeDocument(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('docId') docId: string,
  ) {
    return this.orders.removeDocument(user, id, docId);
  }

  @Put(':id/tests/:orderTestId/insurance')
  @RequirePermissions('insurance:verify')
  @ApiOperation({
    summary:
      'Record the insurance result for one test (covered, self-pay, denied, checking).',
  })
  setTestInsurance(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('orderTestId') orderTestId: string,
    @Body() dto: TestInsuranceDto,
  ) {
    return this.orders.setTestInsurance(user, id, orderTestId, dto);
  }

  @Put(':id/insurance')
  @RequirePermissions('insurance:verify')
  @ApiOperation({
    summary:
      'Operator insurance panel: payer, payment type, amount owed and verified tests.',
  })
  setInsuranceDetails(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: InsuranceDetailsDto,
  ) {
    return this.orders.setInsuranceDetails(user, id, dto);
  }

  @Post(':id/self-pay')
  @RequirePermissions('insurance:verify')
  @HttpCode(200)
  switchToSelfPay(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.orders.switchToSelfPay(user, id);
  }

  @Put(':id/call-confirmed')
  @RequirePermissions('booking:confirm')
  setCallConfirmed(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: FlagDto,
  ) {
    return this.orders.setCallConfirmed(user, id, dto.value);
  }
}
