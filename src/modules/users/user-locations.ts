import type { UserLocationEntity } from '../../database/entities';

/** A user's location ids, and the primary one, from their `user_location` rows. */
export function userLocations(rows: UserLocationEntity[]): {
  locationIds: string[];
  primaryLocationId?: string;
} {
  const primary = rows.find((l) => l.isPrimary)?.locationId;
  return {
    locationIds: rows.map((l) => l.locationId).sort(),
    ...(primary ? { primaryLocationId: primary } : {}),
  };
}
