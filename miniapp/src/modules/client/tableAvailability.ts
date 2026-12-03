export const tableStatuses = {
  FREE: {
    label: 'Свободен',
    symbol: '✓',
    color: 'border-success bg-success-soft text-success',
  },
  HOLD: {
    label: 'Оформляют бронь (HOLD)',
    symbol: 'H',
    color: 'border-warning bg-warning-soft text-warning',
  },
  BOOKED: {
    label: 'Забронирован',
    symbol: 'Б',
    color: 'border-info bg-info-soft text-info',
  },
  OCCUPIED: {
    label: 'Занят',
    symbol: '●',
    color: 'border-occupied bg-occupied-soft text-occupied',
  },
  UNAVAILABLE: {
    label: 'Недоступен',
    symbol: '×',
    color: 'border-field bg-subdued text-ink',
  },
  UNKNOWN: {
    label: 'Доступность не подтверждена',
    symbol: '?',
    color: 'border-field bg-surface text-muted',
  },
};

export const availabilityReasons = {
  LAYOUT_INACTIVE: 'Зал или стол на схеме отключён.',
  TABLE_UNLINKED: 'У стола нет подтверждённой связи с системой бронирования.',
  TABLE_LINK_MISMATCH: 'Связь стола не удалось подтвердить.',
  BOOKING_TABLE_INACTIVE: 'Стол отключён для продаж.',
  NIGHT_CANCELLED: 'Клубная ночь отменена.',
  EVENT_UNLINKED: 'Для клубной ночи не связано событие.',
  EVENT_MISMATCH: 'Связь ночи с событием или его время не подтверждены.',
  OCCUPANCY_CONFLICT:
    'Данные об удержании, брони или сессии противоречат друг другу.',
};

export type TableAvailability = {
  id: string;
  status: keyof typeof tableStatuses;
  reason?: keyof typeof availabilityReasons;
};

export type AvailabilitySnapshot = {
  clubId: string;
  hallId: string;
  nightId: string;
  businessDate: string;
  layoutRevision: string;
  sampledAt: string;
  tables: TableAvailability[];
};

export function validAvailabilityTables(tables: TableAvailability[]) {
  return (
    Array.isArray(tables) &&
    tables.every(
      (row) =>
        row &&
        typeof row.id === 'string' &&
        Object.hasOwn(tableStatuses, row.status),
    ) &&
    new Set(tables.map((row) => row.id)).size === tables.length
  );
}
