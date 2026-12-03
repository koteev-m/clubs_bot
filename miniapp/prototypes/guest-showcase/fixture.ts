import { guestRoot, supportRoot, type Booking, type Floor, type Hold, type Home, type Night, type Table, type guestApi }
  from '../../src/modules/guest-cabinet/guest-api';
import type { Draft } from '../../src/modules/guest-cabinet/GuestCheckout';
import { localDay } from '../../src/modules/guest-cabinet/guest-format';

const clubId = '89001';
const guestId = '89002';
const root = `${guestRoot}/clubs/${clubId}`;
const zone = 'Europe/Moscow';
const hallName = 'Основной зал';
const hour = 60 * 60 * 1000;
export const storageKey = `clubs.guest.${clubId}.${guestId}`;

const tables: Table[] = [
  { id: '2', tableNumber: 2, label: 'У сцены', capacity: 4, minDeposit: '6000', available: true, x: null, y: null },
  { id: '4', tableNumber: 4, label: 'В нише', capacity: 6, recommendedCapacity: 4, minDeposit: '9000', available: true, x: null, y: null },
  { id: '6', tableNumber: 6, label: 'У бара', capacity: 3, minDeposit: '5000', available: false, x: null, y: null },
];

function nextNights(): Night[] {
  const friday = new Date(localDay(new Date().toISOString(), zone) + 'T20:00:00Z');
  friday.setUTCDate(friday.getUTCDate() + ((5 - friday.getUTCDay() + 7) % 7 || 7));
  return ['Частота', 'После полуночи'].map((title, index) => {
    const start = friday.getTime() + index * 24 * hour;
    const startsAt = new Date(start).toISOString();
    return {
      id: String(15 + index), title, timezone: zone, businessDate: localDay(startsAt, zone),
      startsAt, endsAt: new Date(start + 7 * hour).toISOString(), cutoffAt: new Date(start + 5 * hour).toISOString(),
    };
  });
}

function makeHold(night: Night, table: Table): Hold {
  return {
    id: crypto.randomUUID(), tableId: table.id, night, capacity: table.capacity,
    recommendedCapacity: table.recommendedCapacity, minDeposit: table.minDeposit,
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(), retentionMinutes: 30,
    depositRule: {
      mode: 'FIXED', version: 'a'.repeat(64), baseMinor: String(Number(table.minDeposit) * 100),
      extraMinor: '0', includedGuests: null, special: false,
    },
  };
}

function makeBooking(night: Night, table: Table, guests: number, arrivalAt: string): Booking {
  return {
    ...night, id: crypto.randomUUID(), nightId: night.id, hallName, tableNumber: table.tableNumber, guests,
    status: 'BOOKED', upcoming: true, arrivalAt, waitUntil: new Date(Date.parse(arrivalAt) + 30 * 60_000).toISOString(),
    retentionMinutes: 30, minDeposit: table.minDeposit, agreementMinor: null, receivedMinor: '0',
    bookingName: 'Анна', canCancel: true,
  };
}

/** In-memory preview of the existing responses. All requests stay in the browser. */
export function createFixture(state: string | null) {
  const nights = nextNights();
  let hold = state === 'hold' ? makeHold(nights[0], tables[0]) : null;
  let bookings = state === 'booking'
    ? [makeBooking(nights[0], tables[0], 3, new Date(Date.parse(nights[0].startsAt) + hour).toISOString())]
    : [];
  const draft: Draft | null = hold ? {
    nightId: hold.night.id, table: { ...tables[0], hallName }, hold,
    holdKey: crypto.randomUUID(), confirmKey: crypto.randomUUID(),
    guests: 3, time: '', instant: '', uncertain: false,
  } : null;

  function home(): Home {
    return {
      clubId, guestId, name: 'Контур', timezone: zone, address: 'Москва · вымышленная площадка',
      description: 'Электронная музыка, камерный зал и встречи до утра.',
      guestName: 'Анна', username: null, holdMinutes: 5, retentionMinutes: 30,
      supportReady: false, nights, bookings,
    };
  }

  type RequestOptions = Parameters<ReturnType<typeof guestApi>>[1];
  async function respond(url: string, options?: RequestOptions): Promise<unknown> {
    const night = nights.find((item) => url === root + '/nights/' + item.id);
    if (night) {
      const listed = tables.map((table) => ({
        ...table,
        available: table.available && !bookings.some((booking) => booking.upcoming &&
          booking.nightId === night.id && booking.tableNumber === table.tableNumber),
      }));
      return { night, halls: [{ id: '1', name: hallName, layoutRevision: '1', plan: null, tables: listed }] } satisfies Floor;
    }
    if (url === root + '/holds' && options?.method === 'POST') {
      const body = options.data as { nightId: string; tableId: string };
      const selected = nights.find((item) => item.id === body.nightId);
      const table = tables.find((item) => item.id === body.tableId && item.available);
      if (!selected || !table) throw new Error('Unknown demo table');
      hold = makeHold(selected, table);
      return hold;
    }
    if (hold && url === root + '/holds/' + hold.id + '/release') {
      hold = null;
      return {};
    }
    if (hold && url === root + '/bookings' && options?.method === 'POST') {
      const body = options.data as { guests: number; arrivalAt: string };
      const table = tables.find((item) => item.id === hold?.tableId);
      if (!table) throw new Error('Unknown demo hold');
      const booking = makeBooking(hold.night, table, body.guests, body.arrivalAt);
      bookings = [...bookings, booking];
      hold = null;
      return booking;
    }
    const cancellable = bookings.find((booking) => url === root + '/bookings/' + booking.id + '/cancel');
    if (cancellable) {
      const cancelled = { ...cancellable, status: 'CANCELLED', upcoming: false, canCancel: false };
      bookings = bookings.map((booking) => booking.id === cancelled.id ? cancelled : booking);
      return cancelled;
    }
    if (url === '/api/guest-cabinet-invitations/clubs/' + clubId) return { invitations: [] };
    if (url === '/api/guest-club-music/' + clubId) return { items: [], next: null };
    if (url === supportRoot + '/' + clubId + '/tickets/my') return [];
    if (url === root + '/visits') return { visits: [] };
    throw new Error('Unexpected local fixture route');
  }

  const request: ReturnType<typeof guestApi> = async <T>(url: string, options?: RequestOptions) =>
    await respond(url, options) as T;
  return { home, request, draft };
}
