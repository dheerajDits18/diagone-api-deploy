import {
  Injectable,
  StreamableFile,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map, type Observable } from 'rxjs';
import type { AuthUser } from '../auth-user';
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

/** A result whose message depends on what happened, such as whether an email was sent. Overrides @ResponseMessage. */
export class WithMessage<T> {
  constructor(
    readonly data: T,
    readonly message: string,
  ) {}
}

export interface ApiEnvelope<T> {
  success: true;
  data: T;
  message?: string;
  meta?: { total: number; limit: number; offset: number };
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' &&
  v !== null &&
  !Buffer.isBuffer(v) &&
  !(v instanceof Date);

/**
 * O3 / B9: clinic (practice) users never see which technician is booked, the technician list or leave,
 * or how many technicians are free. This one place covers every route that returns those fields.
 */
export function hideTechniciansFromPractice(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hideTechniciansFromPractice);
  if (!isObject(value)) return value;
  const out: Json = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === 'appointment' && isObject(v)) {
      const { technicianId: _hidden, ...rest } = v;
      out[k] = hideTechniciansFromPractice(rest);
    } else if (
      (k === 'technicians' || k === 'technicianLeave') &&
      Array.isArray(v) &&
      'timeWindows' in value
    )
      out[k] = [];
    else out[k] = hideTechniciansFromPractice(v);
  }
  // A time window shows only whether it is open, not how many technicians are free.
  if (typeof out.windowId === 'string' && typeof out.capacity === 'number')
    out.capacity = out.available ? 1 : 0;
  return out;
}

/**
 * A4 / B8: a draft report is visible only to people who may write it: the lab's specialist for a
 * report the lab signs (L2), someone who can diagnose for any other. Everyone else gets the order
 * without `report` until the report is finalized.
 */
export function hideDraftReport(
  value: unknown,
  may: { diagnose: boolean; signLab: boolean },
): unknown {
  if (Array.isArray(value)) return value.map((v) => hideDraftReport(v, may));
  if (!isObject(value)) return value;
  const out: Json = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === 'report' && isObject(v) && 'attested' in v && !v.finalizedAt) {
      const writer =
        v.signerKind === 'lab_specialist' ? may.signLab : may.diagnose;
      if (!writer) continue;
    }
    out[k] = hideDraftReport(v, may);
  }
  return out;
}

/**
 * A6: clinic staff see what the technician recorded for a test (its answers and measured values) only
 * once the report is signed. They never see what the doctor sent back to be corrected.
 */
export function hideUnsignedRecords(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hideUnsignedRecords);
  if (!isObject(value)) return value;
  const isSigned = isObject(value.report) && !!value.report.finalizedAt;
  const out: Json = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === 'corrections' && 'orderNumber' in value) continue;
    out[k] =
      k === 'tests' && 'orderNumber' in value && Array.isArray(v) && !isSigned
        ? v.map(({ record: _hidden, ...test }: Json) => test)
        : hideUnsignedRecords(v);
  }
  return out;
}

/** Wraps every successful response as { success: true, data, message?, meta? }. */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Observable<ApiEnvelope<unknown>> {
    const user = context.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    const practiceUser = !!user?.practiceId;
    const may = {
      diagnose: !!user?.permissions?.has('report:diagnose'),
      signLab: !!user?.permissions?.has('report:sign_lab'),
    };
    const redact = (data: unknown) => {
      let out = data;
      if (practiceUser) out = hideTechniciansFromPractice(out);
      if (user) out = hideDraftReport(out, may);
      if (practiceUser && !may.diagnose) out = hideUnsignedRecords(out);
      return out;
    };
    const message = this.reflector.get<string | undefined>(
      RESPONSE_MESSAGE,
      context.getHandler(),
    );
    return next.handle().pipe(
      map((body: unknown) => {
        // A file download is the file itself, not JSON (B2).
        if (body instanceof StreamableFile)
          return body as unknown as ApiEnvelope<unknown>;
        if (body instanceof Paged) {
          return {
            success: true as const,
            data: redact(body.items) as unknown[],
            meta: { total: body.total, limit: body.limit, offset: body.offset },
            ...(message ? { message } : {}),
          };
        }
        if (body instanceof WithMessage)
          return {
            success: true as const,
            data: redact(body.data ?? null),
            message: body.message,
          };
        return {
          success: true as const,
          data: redact(body ?? null),
          ...(message ? { message } : {}),
        };
      }),
    );
  }
}
