import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  QuestionAnswerDto,
  QuestionnaireResponseDto,
  SignatureInputDto,
} from './common.dto';
import { ITEM_ID_RE } from '../../reference/reference.dto';

export class MedicalHistoryDto {
  @ApiProperty({ type: QuestionnaireResponseDto })
  @ValidateNested()
  @Type(() => QuestionnaireResponseDto)
  response!: QuestionnaireResponseDto;
  @ApiPropertyOptional({ type: [SignatureInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => SignatureInputDto)
  signatures?: SignatureInputDto[];
}

export class SignaturesDto {
  @ApiProperty({ type: [SignatureInputDto] })
  @IsArray()
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => SignatureInputDto)
  signatures!: SignatureInputDto[];
}

export class DeclinationDto {
  @ApiProperty() @IsString() @MaxLength(200) reason!: string;
  @ApiProperty() @IsString() @MaxLength(2000) explanation!: string;
  @ApiProperty({
    type: SignatureInputDto,
    description: 'Patient signature on the declination report.',
  })
  @ValidateNested()
  @Type(() => SignatureInputDto)
  signature!: SignatureInputDto;
}

const MAX_VALUE = 1_000_000_000;

export class ValueInputDto {
  @ApiProperty() @Matches(ITEM_ID_RE) valueId!: string;
  @ApiProperty({
    enum: ['left', 'right', null],
    nullable: true,
    description: 'Null for a value recorded once.',
  })
  @IsIn(['left', 'right', null])
  side!: 'left' | 'right' | null;
  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(-MAX_VALUE)
  @Max(MAX_VALUE)
  value!: number;
}

export class TestOutcomeDto {
  @ApiProperty({ enum: ['pending', 'performed', 'declined', 'skipped'] })
  @IsIn(['pending', 'performed', 'declined', 'skipped'])
  status!: 'pending' | 'performed' | 'declined' | 'skipped';
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  notes?: string;
  @ApiPropertyOptional({ type: DeclinationDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => DeclinationDto)
  declination?: DeclinationDto;
  @ApiPropertyOptional({
    type: [QuestionAnswerDto],
    description:
      "Performed only: answers to the test's own questions. Replaces what was saved; may be unfinished until submit.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => QuestionAnswerDto)
  answers?: QuestionAnswerDto[];
  @ApiPropertyOptional({
    type: [ValueInputDto],
    description:
      'Performed only: the measured values. Replaces what was saved.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(120)
  @ValidateNested({ each: true })
  @Type(() => ValueInputDto)
  values?: ValueInputDto[];
}

export class TestFindingDto {
  @ApiProperty() @IsUUID() orderTestId!: string;
  @ApiProperty({
    enum: ['normal', 'abnormal', null],
    nullable: true,
    description: "The doctor's own choice. Null: not chosen.",
  })
  @IsIn(['normal', 'abnormal', null])
  result!: 'normal' | 'abnormal' | null;
  @ApiProperty() @IsString() @MaxLength(4000) impression!: string;
}

export class DiagnosisFormDto {
  @ApiPropertyOptional({
    type: [TestFindingDto],
    description:
      'One for each performed test. On the earlier fixed form, only for a test without a field of its own. A test left out keeps its saved finding.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => TestFindingDto)
  findings?: TestFindingDto[];
  @ApiPropertyOptional({
    description:
      'How often the order had been sent back when the doctor opened it. Refused if it was corrected since.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  correctionsSeen?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  medicalHistory?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  cstOption?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  cstImpression?: string;
  @ApiPropertyOptional({ enum: ['normal', 'abnormal', ''] })
  @IsOptional()
  @IsIn(['normal', 'abnormal', ''])
  cstResult?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  ctsibInterpretation?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['normal', 'abnormal', ''])
  ctsibResult?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  tympInterpretation?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['normal', 'abnormal', ''])
  tympResult?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() oaeInterpretation?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() abrInterpretation?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['normal', 'abnormal', ''])
  abrResult?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['normal', 'abnormal', ''])
  ovempResult?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  rightAmplitude?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  leftAmplitude?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  ecochgImpression?: string;
  @ApiPropertyOptional({
    description:
      'The report\'s "Answer" line: the signer\'s conclusion. A draft may be empty or longer; signing needs 1 to 300 characters.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  answer?: string;
  @ApiPropertyOptional({
    description:
      'The report\'s "Next step" line: what the referring doctor should do. Same limits as `answer`.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  recommendation?: string;
  @ApiPropertyOptional({
    description:
      '"Summary of findings", optional. Printed on the report only when filled in. Not on the earlier fixed form.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  findingsSummary?: string;
}

export class SendBackDto {
  @ApiProperty({
    type: [String],
    description: 'The performed tests to correct. The others stay as they are.',
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(60)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  orderTestIds!: string[];
  @ApiProperty({ description: 'What to correct, for the technician.' })
  @IsString()
  @Matches(/\S/, { message: 'Say what the technician should correct.' })
  @MaxLength(2000)
  reason!: string;
}

export class FinalizeReportDto extends DiagnosisFormDto {
  @ApiProperty({ description: 'Must be true: "I have read and confirmed".' })
  @IsBoolean()
  attested!: boolean;
  @ApiProperty({ type: SignatureInputDto })
  @ValidateNested()
  @Type(() => SignatureInputDto)
  signature!: SignatureInputDto;
}

/** L6: the referring doctor's own diagnosis, added once the lab's specialist has signed. */
export class ClinicianDiagnosisDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(4000) text!: string;
}

export class ResendDeliveryDto {
  @ApiPropertyOptional({ description: 'New email address or fax number' })
  @IsOptional()
  @IsString()
  @MaxLength(254)
  destination?: string;
}
