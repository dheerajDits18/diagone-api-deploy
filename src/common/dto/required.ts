import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, ValidateIf } from 'class-validator';

/**
 * For a field that a record must always have. Do not put such a field in a base class with `IsOptional`:
 * a subclass inherits that, and it switches off the subclass's own checks.
 */
export const Required = (message: string, example?: string) =>
  applyDecorators(ApiProperty({ example }), IsNotEmpty({ message }));

/** The same in a change: it may be left out, but not emptied. `IsOptional` would let null through. */
export const RequiredIfSent = (message: string) =>
  applyDecorators(
    ApiPropertyOptional(),
    ValidateIf((_, value) => value !== undefined),
    IsNotEmpty({ message }),
  );
