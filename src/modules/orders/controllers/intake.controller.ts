import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../../../common/auth-user';
import { CurrentUser, RequirePermissions } from '../../../common/decorators';
import { DOCUMENT_TYPES, uploadOptions } from '../../../common/upload';
import { ConvertIntakeDto, CreateIntakeDto, ListIntakeQueryDto, UpdateIntakeDto } from '../dto/intake.dto';
import { IntakeService } from '../services/intake.service';

@ApiTags('Intake (fax, email, EMR)')
@ApiBearerAuth()
@RequirePermissions('intake:manage')
@Controller('intake')
export class IntakeController {
  constructor(private readonly intake: IntakeService) {}

  @Get()
  list(@Query() q: ListIntakeQueryDto) {
    return this.intake.list(q);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.intake.get(id);
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', uploadOptions))
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiOperation({ summary: 'Add an intake item (Upload EMR or manual entry). Optional file: PDF/PNG/JPEG.' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateIntakeDto, @UploadedFile() file?: Express.Multer.File) {
    return this.intake.create(user, dto, file ? DOCUMENT_TYPES.transform(file) : undefined);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Tag, set status, or assign the caller ID to a practice.' })
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateIntakeDto) {
    return this.intake.update(user, id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Soft-delete from the inbox (audited).' })
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query('reason') reason?: string) {
    return this.intake.remove(user, id, reason);
  }

  @Post(':id/convert')
  @ApiOperation({ summary: 'Place an order from the item: book a technician directly, or hold for missing information.' })
  convert(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ConvertIntakeDto) {
    return this.intake.convert(user, id, dto);
  }
}
