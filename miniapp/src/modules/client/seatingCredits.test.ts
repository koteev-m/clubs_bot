import { expect, it } from 'vitest';
import { seatingCredits } from './seatingCredits';
import type { SeatingDetails } from './clubNightDesk.types';

const seat = (
  id: string,
  sourceKind: SeatingDetails['sourceKind'],
  promoterId: string | null = null,
) => ({
  id,
  tableNumber: 5,
  bookingId: null,
  details: { sourceKind, promoterId, guests: 2, note: null },
  initialSource: { promoterId: '314' },
  corrections: [{ previous: { promoterId: '314' }, current: { promoterId } }],
});
it('counts the current attribution once per seating, including a reused table', () => {
  const corrected = seat('801', 'PROMOTER', '327');
  expect(
    seatingCredits([
      corrected,
      seat('802', 'PROMOTER', '315'),
      corrected,
      seat('803', 'CLUB'),
      seat('804', 'PROMOTER', '327'),
    ]),
  ).toEqual([
    { key: 'PROMOTER:327', promoterId: '327', count: 2 },
    { key: 'PROMOTER:315', promoterId: '315', count: 1 },
    { key: 'CLUB', promoterId: null, count: 1 },
  ]);
});
it('does not turn legacy gaps or conflicting sources into club credits', () => {
  expect(
    seatingCredits([
      seat('11', undefined),
      seat('12', 'UNKNOWN'),
      seat('13', 'PROMOTER'),
      seat('14', 'CLUB'),
      seat('14', 'PROMOTER', '315'),
    ]),
  ).toEqual([{ key: 'UNKNOWN', promoterId: null, count: 4 }]);
});
