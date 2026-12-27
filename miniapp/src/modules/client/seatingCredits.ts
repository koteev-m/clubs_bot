import type { Seating } from './clubNightDesk.types';

type Source = 'UNKNOWN' | 'CLUB' | `PROMOTER:${string}`;

// Only the current details in the authorised night view describe a credit.
// Neither the booking owner nor correction events are additional seatings.
export function seatingCredits(rows: Pick<Seating, 'id' | 'details'>[]) {
  const byId = new Map<string, Source>();
  for (const {
    id,
    details: { sourceKind, promoterId },
  } of rows) {
    const key: Source =
      sourceKind === 'CLUB' && !promoterId
        ? 'CLUB'
        : promoterId && (!sourceKind || sourceKind === 'PROMOTER')
          ? `PROMOTER:${promoterId}`
          : 'UNKNOWN';
    const previous = byId.get(id);
    byId.set(id, previous && previous !== key ? 'UNKNOWN' : key);
  }
  const totals = new Map<Source, number>();
  for (const key of byId.values()) totals.set(key, (totals.get(key) ?? 0) + 1);
  return Array.from(totals, ([key, count]) => ({
    key,
    count,
    promoterId: key.startsWith('PROMOTER:') ? key.slice(9) : null,
  }));
}
