import type { ArgumentMetadata, PipeTransform } from '@nestjs/common';
import { notFound } from './errors';
import { isUuid } from './utils/ids';

/** A route param that names a record by id: `id`, or a name ending in `Id` such as `orderTestId`. */
export const isIdParam = (name: string | undefined): boolean =>
  !!name && (name === 'id' || name.endsWith('Id'));

/**
 * Every record id is a UUID, so an id param that is not one can't name a record. Answer 404 here,
 * before a query runs: sent to the database, the value would fail on the uuid column instead.
 * Params with other names (a role `key`, a `date`) pass through unchecked.
 */
export class UuidParamsPipe implements PipeTransform {
  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    if (metadata.type === 'param' && isIdParam(metadata.data) && !isUuid(value))
      throw notFound();
    return value;
  }
}
