import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsString,
  MaxLength,
} from 'class-validator';
import { DataSource } from 'typeorm';
import type { Course } from '../../contracts/domain';
import type { AuthUser } from '../../common/auth-user';
import { CurrentUser, RequirePermissions } from '../../common/decorators';
import { notFound } from '../../common/errors';
import { newId } from '../../common/utils/ids';
import { AuditService } from '../../core/audit.service';
import { CourseEntity, CourseProgressEntity } from '../../database/entities';

class CourseDto {
  @ApiProperty() @IsString() @MaxLength(200) name!: string;
  @ApiProperty() @IsString() @MaxLength(2000) description!: string;
  @ApiProperty() @IsString() @MaxLength(255) contentFile!: string;
  @ApiProperty({ enum: ['lab', 'tablet', 'ear', 'balance', 'none'] })
  @IsIn(['lab', 'tablet', 'ear', 'balance', 'none'])
  cover!: Course['cover'];
  @ApiProperty({ type: [String], example: ['Diagone Technician'] })
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  audience!: string[];
}

const dto = (
  c: CourseEntity,
  done: Set<string>,
): Course & { completed: boolean } => ({
  id: c.id,
  name: c.name,
  description: c.description,
  contentFile: c.contentFile,
  cover: c.cover,
  audience: c.audience,
  createdAt: c.createdAt.toISOString(),
  completed: done.has(c.id),
});

@ApiTags('Training')
@ApiBearerAuth()
@Controller('courses')
export class TrainingController {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    const [rows, progress] = await Promise.all([
      this.ds
        .getRepository(CourseEntity)
        .find({ where: { isActive: true }, order: { createdAt: 'ASC' } }),
      this.ds
        .getRepository(CourseProgressEntity)
        .find({ where: { userId: user.id } }),
    ]);
    const done = new Set(progress.map((p) => p.courseId));
    return rows.map((c) => dto(c, done));
  }

  @Post()
  @RequirePermissions('user:manage')
  async create(@CurrentUser() user: AuthUser, @Body() body: CourseDto) {
    const row = this.ds
      .getRepository(CourseEntity)
      .create({ id: newId(), ...body, isActive: true, createdAt: new Date() });
    await this.ds.getRepository(CourseEntity).insert(row);
    await this.audit.log(user, {
      category: 'admin',
      action: 'Course added',
      detail: body.name,
      entityId: row.id,
    });
    return dto(row, new Set());
  }

  @Post(':id/complete')
  @HttpCode(200)
  async complete(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    if (!(await this.ds.getRepository(CourseEntity).exists({ where: { id } })))
      throw notFound('Course');
    await this.ds
      .getRepository(CourseProgressEntity)
      .upsert({ courseId: id, userId: user.id }, ['courseId', 'userId']);
    return { courseId: id, completed: true };
  }
}
