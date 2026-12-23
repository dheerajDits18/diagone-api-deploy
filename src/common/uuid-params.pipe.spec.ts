import type { ArgumentMetadata } from '@nestjs/common';
import { AppException } from './errors';
import { UuidParamsPipe } from './uuid-params.pipe';

const pipe = new UuidParamsPipe();
const param = (data: string): ArgumentMetadata => ({ type: 'param', data });
const UUID = '0190f1c2-7a3b-7c4d-8e5f-6a7b8c9d0e1f';

describe('UuidParamsPipe', () => {
  it('passes a UUID in an id param', () => {
    expect(pipe.transform(UUID, param('id'))).toBe(UUID);
    expect(pipe.transform(UUID.toUpperCase(), param('orderTestId'))).toBe(
      UUID.toUpperCase(),
    );
  });

  it('answers 404 for an id param that is not a UUID, such as an old order number', () => {
    for (const [value, name] of [
      ['DG-24117', 'id'],
      ['us_mei', 'userId'],
      ['', 'fileId'],
    ]) {
      let caught: unknown;
      try {
        pipe.transform(value, param(name));
      } catch (e) {
        caught = e;
      }
      expect(caught, `${name}=${value}`).toBeInstanceOf(AppException);
      expect((caught as AppException).getStatus()).toBe(404);
      expect((caught as AppException).code).toBe('NOT_FOUND');
    }
  });

  it('leaves other params, query strings and bodies alone', () => {
    expect(pipe.transform('clinic', param('key'))).toBe('clinic');
    expect(pipe.transform('2026-12-23', param('date'))).toBe('2026-12-23');
    expect(pipe.transform('DG-24117', { type: 'query', data: 'id' })).toBe(
      'DG-24117',
    );
    const body = { id: 'not-a-uuid' };
    expect(pipe.transform(body, { type: 'body' })).toBe(body);
  });
});
