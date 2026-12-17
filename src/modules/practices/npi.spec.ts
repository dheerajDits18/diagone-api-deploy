import { isValidNpi } from './practices.service';

describe('NPI check digit', () => {
  it('accepts a valid NPI and rejects a typo', () => {
    expect(isValidNpi('1234567893')).toBe(true);
    expect(isValidNpi('1234567890')).toBe(false);
    expect(isValidNpi('12345')).toBe(false);
  });
});
