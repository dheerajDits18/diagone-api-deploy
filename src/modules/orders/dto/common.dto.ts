import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { DATE_RE } from '../../../common/utils/dates';
import type { Signature } from '../../../contracts/domain';

export const WINDOW_RE = /^w[1-9]$/;

export class Icd10CodeDto {
  @ApiProperty({ example: 'H81.11' }) @Matches(/^[A-TV-Z][0-9][0-9A-Z](\.[0-9A-Z]{1,4})?$/, { message: 'code must be a valid ICD-10 code.' }) code!: string;
  @ApiProperty() @IsString() @MaxLength(300) description!: string;
}

export class WindowPickDto {
  @ApiProperty({ example: '2026-12-22' }) @Matches(DATE_RE) date!: string;
  @ApiProperty({ example: 'w1' }) @Matches(WINDOW_RE) windowId!: string;
}

/** A signature captured on the pad. The server stamps time, IP and content hash. */
export class SignatureInputDto {
  @ApiProperty() @IsString() @MaxLength(120) signerName!: string;
  /** A request may name only these three; the server sets 'specialist' itself when the lab's specialist signs (L3). */
  @ApiProperty({ enum: ['patient', 'technician', 'doctor'] }) @IsIn(['patient', 'technician', 'doctor']) signerRole!: Signature['signerRole'];
  @ApiPropertyOptional({ description: 'PNG data URL, or null for click-to-attest.', nullable: true })
  @IsOptional()
  @Matches(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/, { message: 'image must be a PNG data URL.' })
  @MaxLength(700_000)
  image?: string | null;
  @ApiPropertyOptional({ example: 'Diagone tablet AUS-S-03' }) @IsOptional() @IsString() @MaxLength(160) device?: string;
}

export class QuestionAnswerDto {
  @ApiProperty() @IsString() @MaxLength(40) questionId!: string;
  @ApiProperty() @IsString() @MaxLength(4000) value!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) explanation?: string;
}

export class QuestionnaireResponseDto {
  @ApiProperty() @IsString() @MaxLength(40) questionSetId!: string;
  @ApiProperty() @IsInt() @Min(1) questionSetVersion!: number;
  @ApiProperty({ type: [QuestionAnswerDto] }) @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => QuestionAnswerDto) answers!: QuestionAnswerDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) answeredBy?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() answeredAt?: string;
}

export class ReasonDto {
  @ApiProperty() @IsString() @MaxLength(1000) reason!: string;
}

export class FlagDto {
  @ApiProperty() @IsBoolean() value!: boolean;
}
