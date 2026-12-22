import { Injectable, StreamableFile, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map, type Observable } from 'rxjs';
import { RESPONSE_MESSAGE } from '../decorators';

/** A list result with paging metadata. Returned by list endpoints, unwrapped into { data, meta }. */
export class Paged<T> {
  constructor(
    readonly items: T[],
    readonly total: number,
    readonly limit: number,
    readonly offset: number,
  ) {}
}

export interface ApiEnvelope<T> {
  success: true;
  data: T;
  message?: string;
  meta?: { total: number; limit: number; offset: number };
}

/** Wraps every successful response as { success: true, data, message?, meta? }. */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<ApiEnvelope<unknown>> {
    const message = this.reflector.get<string | undefined>(RESPONSE_MESSAGE, context.getHandler());
    return next.handle().pipe(
      map((body: unknown) => {
        // A file download is the file itself, not JSON (B2).
        if (body instanceof StreamableFile) return body as unknown as ApiEnvelope<unknown>;
        if (body instanceof Paged) {
          return { success: true as const, data: body.items, meta: { total: body.total, limit: body.limit, offset: body.offset }, ...(message ? { message } : {}) };
        }
        return { success: true as const, data: body ?? null, ...(message ? { message } : {}) };
      }),
    );
  }
}
