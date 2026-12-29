import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { DATE_RE } from '../../common/utils/dates';

export class IcdCodeDto {
  @ApiProperty({ example: 'H81.399' })
  @Matches(/^[A-TV-Z][0-9][0-9A-Z](\.[0-9A-Z]{1,4})?$/, {
    message: 'code must be a valid ICD-10 code.',
  })
  code!: string;
  @ApiProperty() @IsString() @MaxLength(300) description!: string;
}

export class TestTypeDto {
  @ApiProperty() @IsString() @MaxLength(20) code!: string;
  @ApiProperty() @IsString() @MaxLength(160) name!: string;
  @ApiProperty() @Matches(/^\d{5}$/) cpt!: string;
  @ApiProperty() @IsString() @MaxLength(1000) description!: string;
  @ApiProperty() @IsString() @MaxLength(300) testingPrompt!: string;
}

export class UpdateTestTypeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  name?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d{5}$/) cpt?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  testingPrompt?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class SkillsDto {
  @ApiProperty({ type: [String], description: 'Test ids.' })
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  skills!: string[];
}

export class LeaveDto {
  @ApiProperty() @Matches(DATE_RE) date!: string;
  @ApiProperty() @IsString() @MaxLength(200) reason!: string;
}

/** Ids of questions and measured values. They name an answer for as long as the order exists. */
export const ITEM_ID_RE = /^[\w-]{1,40}$/;

export class ShowIfDto {
  @ApiProperty() @Matches(ITEM_ID_RE) questionId!: string;
  @ApiProperty() @IsString() @MaxLength(200) value!: string;
}

export class QuestionDto {
  @ApiProperty() @Matches(ITEM_ID_RE) id!: string;
  @ApiProperty() @IsString() @MaxLength(500) prompt!: string;
  @ApiProperty({ enum: ['yes_no', 'single_choice', 'multi_choice', 'text'] })
  @IsIn(['yes_no', 'single_choice', 'multi_choice', 'text'])
  type!: 'yes_no' | 'single_choice' | 'multi_choice' | 'text';
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  options?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() explainWhenYes?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  explainPrompt?: string;
  @ApiPropertyOptional({ type: ShowIfDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ShowIfDto)
  showIf?: ShowIfDto;
  @ApiProperty() @IsBoolean() required!: boolean;
}

export class QuestionSetDto {
  @ApiProperty() @IsString() @MaxLength(160) name!: string;
  @ApiProperty({ enum: ['medical_history', 'test'] })
  @IsIn(['medical_history', 'test'])
  scope!: 'medical_history' | 'test';
  @ApiPropertyOptional() @IsOptional() @IsString() testId?: string;
  @ApiProperty({ type: [QuestionDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => QuestionDto)
  questions!: QuestionDto[];
  @ApiPropertyOptional({
    description:
      'New version of an existing set (published sets are never edited in place).',
  })
  @IsOptional()
  @IsString()
  basedOn?: string;
}

export class SettingDto {
  @ApiProperty() @IsDefined() value!: unknown;
}

export class DiagoneLocationDto {
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiProperty() @IsString() line1!: string;
  @ApiProperty() @IsString() city!: string;
  @ApiProperty() @Matches(/^[A-Z]{2}$/) state!: string;
  @ApiProperty() @Matches(/^\d{5}$/) zip!: string;
  @ApiProperty() @Type(() => Number) @IsLatitude() lat!: number;
  @ApiProperty() @Type(() => Number) @IsLongitude() lng!: number;
  @ApiProperty() @IsString() phone!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() region?: string;
}

/** L1: who signs the test reports of orders at a location. */
export class ReportSignerDto {
  @ApiProperty({ enum: ['referring_doctor', 'lab_specialist'] })
  @IsIn(['referring_doctor', 'lab_specialist'])
  reportSigner!: 'referring_doctor' | 'lab_specialist';
}

export class VersionDto {
  @ApiProperty() @IsInt() @Min(1) version!: number;
}
