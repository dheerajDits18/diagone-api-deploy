import { HttpException, HttpStatus } from '@nestjs/common';

/** Error codes from the LLD error catalog (§4.2). */
export type ErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'INVALID_CREDENTIALS'
  | 'ACCOUNT_LOCKED'
  | 'TOKEN_REUSED'
  | 'REFRESH_RACE'
  | 'LINK_INVALID'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT_UNIQUE'
  | 'IN_USE'
  | 'VERSION_CONFLICT'
  | 'ORDER_INVALID_STATE'
  | 'SLOT_UNAVAILABLE'
  | 'VISIT_NOT_TODAY'
  | 'HOLD_EXPIRED'
  | 'WINDOW_TOO_SOON'
  | 'WINDOW_TOO_SOON'
  | 'PRIOR_AUTH_PENDING'
  | 'TECHNICIAN_NOT_ELIGIBLE'
  | 'TESTS_NOT_RESOLVED'
  | 'INSURANCE_NOT_VERIFIED'
  | 'SIGNATURES_MISSING'
  | 'DOCUMENT_LOCKED'
  | 'SIGNER_NOT_ALLOWED'
  | 'LICENCE_INVALID'
  | 'DUPLICATE_ORDER'
  | 'DRAFT_OFF'
  | 'DRAFT_LIMIT'
  | 'DRAFT_IDENTIFIERS'
  | 'DRAFT_NOT_MADE'
  | 'ROLE_PROTECTED'
  | 'PERMISSION_PROTECTED'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'RATE_LIMITED'
  | 'COMPANY_SUSPENDED'
  | 'CLOSED_DAY_HAS_VISITS'
  | 'INTERNAL';

export class AppException extends HttpException {
  constructor(
    readonly code: ErrorCode,
    message: string,
    status: HttpStatus,
    readonly details?: Record<string, unknown>,
  ) {
    super({ code, message, details }, status);
  }
}

export const notFound = (what = 'Record') =>
  new AppException('NOT_FOUND', `${what} not found.`, HttpStatus.NOT_FOUND);
export const forbidden = (message = 'You do not have permission to do that.') =>
  new AppException('FORBIDDEN', message, HttpStatus.FORBIDDEN);
export const conflict = (
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
) => new AppException(code, message, HttpStatus.CONFLICT, details);
export const badRequest = (
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
) => new AppException(code, message, HttpStatus.BAD_REQUEST, details);
