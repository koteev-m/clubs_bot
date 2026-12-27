import type { Hall, TableStatus } from './clubNightDesk.types';

export const statusLabels: Record<TableStatus, string> = {
  free: 'Свободно',
  reserved: 'В брони',
  seated: 'Занято',
  holding: 'Оформление',
  stopped: 'Стоп продаж',
  unavailable: 'Недоступно',
};

export const statuses = Object.keys(statusLabels) as TableStatus[];

export function hallCounts(tables: Hall['tables']) {
  const result = { free: 0, reserved: 0, seated: 0, holding: 0, stopped: 0, unavailable: 0 };
  for (const table of tables) result[table.status]++;
  return result;
}
