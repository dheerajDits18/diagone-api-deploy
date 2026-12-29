import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { BUILT_IN_PARTS, OWN_PARTS } from '../../common/utils/report-parts';
import type { ReportPartKind } from '../../contracts/domain';
import { ITEM_ID_RE, QuestionDto } from '../reference/reference.dto';

const orNull = (_: unknown, value: unknown) => value !== null;
const MAX_AGE = 130;
/** Fits the price column, and is far above any real price. */
const MAX_PRICE_CENTS = 100_000_000;

export class AgeLimitDto {
  @ApiProperty() @IsInt() @Min(0) @Max(MAX_AGE) fromAge!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'Null: no end.' })
  @ValidateIf(orNull)
  @IsInt()
  @Min(0)
  @Max(MAX_AGE)
  toAge!: number | null;
  @ApiProperty({ nullable: true, type: Number })
  @ValidateIf(orNull)
  @IsNumber({ maxDecimalPlaces: 6 })
  low!: number | null;
  @ApiProperty({ nullable: true, type: Number })
  @ValidateIf(orNull)
  @IsNumber({ maxDecimalPlaces: 6 })
  high!: number | null;
  @ApiProperty() @IsString() @MaxLength(300) note!: string;
}

export class MeasuredValueDto {
  @ApiProperty() @Matches(ITEM_ID_RE) id!: string;
  @ApiProperty() @IsString() @MaxLength(120) label!: string;
  @ApiProperty() @IsString() @MaxLength(30) unit!: string;
  @ApiProperty({ enum: ['single', 'left_right'] })
  @IsIn(['single', 'left_right'])
  sides!: 'single' | 'left_right';
  @ApiProperty() @IsBoolean() required!: boolean;
  @ApiProperty({ type: [AgeLimitDto] })
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => AgeLimitDto)
  limits!: AgeLimitDto[];
}

const PART_KINDS: ReportPartKind[] = [...BUILT_IN_PARTS, ...OWN_PARTS];

export class ReportPartStyleDto {
  @ApiPropertyOptional({ enum: ['left', 'center', 'right'] })
  @IsOptional()
  @IsIn(['left', 'center', 'right'])
  align?: 'left' | 'center' | 'right';
  @ApiPropertyOptional({
    description: "Letter size or a spacer's height, in points.",
  })
  @IsOptional()
  @IsInt()
  @Min(6)
  @Max(72)
  size?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() bold?: boolean;
  @ApiPropertyOptional({ example: '#0b6a9a' })
  @IsOptional()
  @Matches(/^#[0-9a-f]{6}$/i)
  color?: string;
  @ApiPropertyOptional({ description: "An image's width in percent." })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(100)
  width?: number;
}

export class ReportPartDto {
  @ApiProperty() @Matches(ITEM_ID_RE) id!: string;
  @ApiProperty({ enum: PART_KINDS }) @IsIn(PART_KINDS) kind!: ReportPartKind;
  @ApiProperty({ description: 'Empty: the standard name.' })
  @IsString()
  @MaxLength(120)
  title!: string;
  @ApiProperty({
    description:
      'What a "text" or "heading" says, or the code of an "html" part.',
  })
  @IsString()
  @MaxLength(10_000)
  text!: string;
  @ApiPropertyOptional({
    description: 'For the kind "image": from `POST /company/report-images`.',
  })
  @IsOptional()
  @IsUUID('all')
  imageId?: string;
  @ApiPropertyOptional({ type: ReportPartStyleDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ReportPartStyleDto)
  style?: ReportPartStyleDto;
  @ApiProperty() @IsBoolean() isOn!: boolean;
}

export class ReportWordingDto {
  @ApiProperty() @IsString() @MaxLength(160) heading!: string;
  @ApiProperty() @IsString() @MaxLength(4000) text!: string;
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(1000, { each: true })
  phrases!: string[];
  @ApiProperty() @IsBoolean() resultRequired!: boolean;
  @ApiPropertyOptional({
    type: [ReportPartDto],
    description: 'In print order. Left out: the standard layout.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => ReportPartDto)
  parts?: ReportPartDto[];
}

export class TestProfileDto {
  @ApiProperty({ type: [QuestionDto] })
  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => QuestionDto)
  questions!: QuestionDto[];
  @ApiProperty({ type: [MeasuredValueDto] })
  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => MeasuredValueDto)
  values!: MeasuredValueDto[];
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @Matches(ITEM_ID_RE, { each: true })
  historyQuestionIds!: string[];
  @ApiProperty() @IsString() @MaxLength(8000) preparation!: string;
  @ApiPropertyOptional({
    description:
      'Orders with this test need a hearing test document. Left out: no.',
  })
  @IsOptional()
  @IsBoolean()
  needsHearingTest?: boolean;
  @ApiProperty({ type: ReportWordingDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => ReportWordingDto)
  report!: ReportWordingDto;
}

/** Which saved draft the caller has open. Null when there was none. */
export class DraftSeenDto {
  @ApiProperty({
    nullable: true,
    type: String,
    description: "The draft's `savedAt` as last loaded, or null for no draft.",
  })
  @ValidateIf(orNull)
  @IsISO8601()
  savedAt!: string | null;
}

export class TestContentDto {
  @ApiProperty() @IsString() @MaxLength(160) name!: string;
  @ApiProperty({ example: '92540' }) @IsString() @MaxLength(5) cpt!: string;
  @ApiProperty() @IsString() @MaxLength(1000) description!: string;
  @ApiProperty() @IsString() @MaxLength(300) testingPrompt!: string;
  @ApiProperty({ type: TestProfileDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => TestProfileDto)
  profile!: TestProfileDto;
}

export class SaveTestDraftDto extends IntersectionType(
  DraftSeenDto,
  TestContentDto,
) {}

export class NewTestDto {
  @ApiProperty({ example: 'VHIT', description: 'Fixed once the test exists.' })
  @Matches(/^[\w-]+( [\w-]+)*$/, {
    message: 'code may have letters, digits, spaces, "-" and "_".',
  })
  @MaxLength(20)
  code!: string;
  @ApiProperty()
  @Matches(/\S/, { message: 'name is required.' })
  @MaxLength(160)
  name!: string;
}

export class TurnTestDto {
  @ApiProperty() @IsBoolean() isOn!: boolean;
}

export class ClinicPriceDto {
  @ApiProperty() @IsUUID('all') practiceId!: string;
  @ApiProperty({ description: 'Cents' })
  @IsInt()
  @Min(0)
  @Max(MAX_PRICE_CENTS)
  price!: number;
}

export class AvailabilityDto {
  @ApiProperty({
    type: [ClinicPriceDto],
    description: 'Every clinic that may order the test. The others lose it.',
  })
  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique((c: ClinicPriceDto) => c?.practiceId)
  @ValidateNested({ each: true })
  @Type(() => ClinicPriceDto)
  clinics!: ClinicPriceDto[];
  @ApiProperty({
    type: [String],
    description: 'Every technician who can perform it.',
  })
  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  technicianIds!: string[];
}

export class SaveHistoryDraftDto extends DraftSeenDto {
  @ApiProperty({ type: [QuestionDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => QuestionDto)
  questions!: QuestionDto[];
}

export class ReportSettingsDto {
  @ApiProperty() @IsBoolean() cstSection!: boolean;
}
