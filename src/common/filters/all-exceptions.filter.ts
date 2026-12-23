import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { QueryFailedError } from 'typeorm';
import { AppException } from '../errors';

interface ErrorBody {
  success: false;
  data: null;
  message: string;
  error: { code: string; details?: unknown; requestId?: string };
}

const STATUS_CODES: Record<number, string> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'FILE_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
};

const dbCode = (e: QueryFailedError): string =>
  (e as QueryFailedError & { code?: string }).code ?? '';

/** Postgres error codes the database raises for bad input, mapped to API errors. */
const DB_ERRORS: Record<
  string,
  { status: number; code: string; message: string }
> = {
  // unique_violation
  '23505': {
    status: HttpStatus.CONFLICT,
    code: 'CONFLICT_UNIQUE',
    message: 'A record with these details already exists.',
  },
  // foreign_key_violation: the record points at something that does not exist, or is still in use
  '23503': {
    status: HttpStatus.CONFLICT,
    code: 'IN_USE',
    message:
      'This record is linked to another record that is missing or still in use.',
  },
  // check_violation (including the role triggers)
  '23514': {
    status: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Some fields are not valid.',
  },
  // invalid_text_representation: an id that is not a UUID can't name any record
  '22P02': {
    status: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Not found.',
  },
  // invalid_datetime_format, datetime_field_overflow
  '22007': {
    status: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Some fields are not valid.',
  },
  '22008': {
    status: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Some fields are not valid.',
  },
};

/**
 * Every error leaves as { success: false, data: null, message, error: { code, details, requestId } }.
 * Unexpected errors are logged without request bodies (PHI) and return a generic message.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { requestId?: string }>();
    const requestId = req.requestId;
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let body: ErrorBody;

    if (exception instanceof AppException) {
      status = exception.getStatus();
      body = {
        success: false,
        data: null,
        message: exception.message,
        error: { code: exception.code, details: exception.details, requestId },
      };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const r = exception.getResponse();
      const raw =
        typeof r === 'string'
          ? r
          : ((r as { message?: string | string[] }).message ??
            exception.message);
      const fields = Array.isArray(raw) ? raw : undefined;
      const message = fields ? 'Some fields are not valid.' : String(raw);
      body = {
        success: false,
        data: null,
        message,
        error: {
          code: STATUS_CODES[status] ?? 'ERROR',
          details: fields ? { fields } : undefined,
          requestId,
        },
      };
    } else if (
      exception instanceof QueryFailedError &&
      DB_ERRORS[dbCode(exception)]
    ) {
      // The database's own checks: unique keys, foreign keys, CHECK constraints and column types.
      const e = DB_ERRORS[dbCode(exception)];
      status = e.status;
      body = {
        success: false,
        data: null,
        message: e.message,
        error: { code: e.code, requestId },
      };
    } else {
      const err = exception as Error;
      this.logger.error(
        `${req.method} ${req.path} failed [${requestId}]: ${err?.message}`,
        err?.stack,
      );
      body = {
        success: false,
        data: null,
        message: 'Something went wrong. Please try again.',
        error: { code: 'INTERNAL', requestId },
      };
    }
    res.status(status).json(body);
  }
}
