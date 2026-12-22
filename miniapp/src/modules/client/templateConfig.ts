export type Configuration = {
  weekly?: { days: number[]; open: string; close: string };
  booking?: {
    cutoffMinutes: number;
    holdMinutes: number | null;
    retentionMinutes: number;
  };
  tables?: { count: number; capacity: number; minDeposit: string };
  finance?: { group: string; articles: string[]; bracelets: string[] };
  modules?: { earlyWindowMinutes: number };
};
export interface Revision {
  id: string;
  name: string;
  family: string;
  version: number;
  published: boolean;
  settings: Configuration;
}
export type Library = { clientId: string; revisions: Revision[] };
export const sections = {
  weekly: 'Рабочие дни',
  booking: 'Бронирование',
  tables: 'Зал и столы',
  finance: 'Финансовые справочники',
  modules: 'Ранний приход',
};
export type Section = keyof Configuration;
export const keys = Object.keys(sections) as Section[];
export const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export const defaults: Required<Configuration> = {
  weekly: { days: [5, 6], open: '22:00', close: '05:00' },
  booking: { cutoffMinutes: 60, holdMinutes: 10, retentionMinutes: 15 },
  tables: { count: 8, capacity: 4, minDeposit: '0' },
  finance: { group: '', articles: [], bracelets: [] },
  modules: { earlyWindowMinutes: 60 },
};

export function latest(revisions: Revision[], published = false) {
  const versions = new Map<string, Revision>();
  for (const row of revisions) {
    if (published && !row.published) continue;
    if ((versions.get(row.family)?.version ?? 0) < row.version)
      versions.set(row.family, row);
  }
  return [...versions.values()].sort((a, b) =>
    a.name.localeCompare(b.name, 'ru'),
  );
}

export function describeConfiguration({
  weekly,
  booking,
  tables,
  finance,
  modules,
}: Configuration) {
  return {
    weekly: weekly && [
      weekly.days.map((day) => weekdays[day - 1]).join(' · '),
      weekly.open +
        ' — ' +
        weekly.close +
        (weekly.open > weekly.close ? ' следующего дня' : ''),
    ],
    booking: booking && [
      booking.cutoffMinutes === 0
        ? 'Принимать до закрытия'
        : 'Остановить приём за ' + booking.cutoffMinutes + ' мин до закрытия',
      booking.holdMinutes === null
        ? 'На оформление — срок не задан'
        : 'На оформление — ' + booking.holdMinutes + ' мин',
      'Ждём гостя ' + booking.retentionMinutes + ' мин',
    ],
    tables: tables && [
      'Основной зал · столов ' +
        tables.count +
        ', мест за столом ' +
        tables.capacity,
      'Депозит от ' + Number(tables.minDeposit).toLocaleString('ru-RU') + ' ₽',
    ],
    finance: finance && [
      finance.group + ' · ' + finance.articles.join(', '),
      'Ручной ввод, включены в итог',
      ...(finance.bracelets.length
        ? ['Браслеты · ' + finance.bracelets.join(', ')]
        : []),
    ],
    modules: modules && [
      modules.earlyWindowMinutes +
        ' мин с открытия. Модуль останется выключенным.',
    ],
  };
}
