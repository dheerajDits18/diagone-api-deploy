import { ArgumentsHost, Catch, HttpException, HttpStatus, Logger, type ExceptionFilter } from '@nestjs/common';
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
      body = { success: false, data: null, message: exception.message, error: { code: exception.code, details: exception.details, requestId } };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const r = exception.getResponse();
      const raw = typeof r === 'string' ? r : ((r as { message?: string | string[] }).message ?? exception.message);
      const fields = Array.isArray(raw) ? raw : undefined;
      const message = fields ? 'Some fields are not valid.' : String(raw);
      body = { success: false, data: null, message, error: { code: STATUS_CODES[status] ?? 'ERROR', details: fields ? { fields } : undefined, requestId } };
    } else if (exception instanceof QueryFailedError && (exception as QueryFailedError & { code?: string }).code === '23505') {
      status = HttpStatus.CONFLICT;
      body = { success: false, data: null, message: 'A record with these details already exists.', error: { code: 'CONFLICT_UNIQUE', requestId } };
    } else {
      const err = exception as Error;
      this.logger.error(`${req.method} ${req.path} failed [${requestId}]: ${err?.message}`, err?.stack);
      body = { success: false, data: null, message: 'Something went wrong. Please try again.', error: { code: 'INTERNAL', requestId } };
    }
    res.status(status).json(body);
  }
}
