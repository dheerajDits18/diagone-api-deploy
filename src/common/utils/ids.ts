import { createHash, randomBytes } from 'node:crypto';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function format(b: Buffer): string {
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/**
 * A new UUID v7 (RFC 9562): 48 bits of Unix time in milliseconds, then random bits. Ids made later
 * sort later, so inserts stay at the end of the primary key index. Every id is made here, by the
 * server; the API never takes an id for a new record from the client.
 */
export function newId(): string {
  const b = randomBytes(16);
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i++)
    b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6] & 0x0f) | 0x70; // version 7
  b[8] = (b[8] & 0x3f) | 0x80; // RFC 9562 variant
  return format(b);
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/**
 * The fixed UUID for a readable seed name such as `us_mei` or `DG-24117` (a UUID v8 made from a
 * SHA-256 hash). Seed data and tests keep their readable names; the database gets real UUIDs. A value
 * that is already a UUID is returned as it is. Seed and test code only.
 */
export function seedId(name: string): string {
  if (isUuid(name)) return name.toLowerCase();
  const b = createHash('sha256')
    .update(`diagone-seed:${name}`)
    .digest()
    .subarray(0, 16);
  b[6] = (b[6] & 0x0f) | 0x80; // version 8 (custom)
  b[8] = (b[8] & 0x3f) | 0x80;
  return format(Buffer.from(b));
}

/** The nil UUID: matches no record. Used where a query needs an id but the caller has none. */
export const NO_ID = '00000000-0000-0000-0000-000000000000';
