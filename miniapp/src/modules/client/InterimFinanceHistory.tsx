export type InterimFinanceEntry = {
  id: string;
  authorId: string;
  people?: { women: number; men: number; rejected: number };
  bracelets?: { id: string; name: string; count: number | null }[];
  articles?: {
    id: string;
    name: string;
    amountMinor: string | null;
    reportSource?: string;
  }[];
  submittedAt: string;
  timezone: string;
  previousAt: string | null;
  revenueMinor: string | null;
  manualRevenueMinor: string | null;
  receiptsMinor: string | null;
  revenueDeltaMinor: string | null;
  manualDeltaMinor: string | null;
  receiptsDeltaMinor: string | null;
  reason: string | null;
  corrections: { id: string; reason: string }[];
};

const signedMoney = (value: string | null) => {
  if (value === null || !/^-?\d+$/.test(value)) return 'Недоступно';
  const negative = value.startsWith('-');
  const digits = (negative ? value.slice(1) : value).padStart(3, '0');
  const rubles =
    new Intl.NumberFormat('ru-RU').format(BigInt(digits.slice(0, -2))) +
    ',' +
    digits.slice(-2);
  return (negative ? '−' : '') + rubles + ' ₽';
};

function interval(current: Date, previous: Date, timeZone: string) {
  const day = new Intl.DateTimeFormat('ru-RU', {
    timeZone,
    dateStyle: 'short',
  });
  const time = new Intl.DateTimeFormat('ru-RU', {
    timeZone,
    timeStyle: 'short',
  });
  const startDay = day.format(previous);
  const endDay = day.format(current);
  return startDay === endDay
    ? time.format(previous) + '–' + time.format(current)
    : startDay +
        ' ' +
        time.format(previous) +
        ' — ' +
        endDay +
        ' ' +
        time.format(current);
}

export default function InterimFinanceHistory({
  rows,
}: {
  rows: InterimFinanceEntry[];
}) {
  if (!rows.length) return null;
  return (
    <section
      className="po-card finance-shift-card"
      aria-label="Промежуточные отчёты"
    >
      <h2>Промежуточные отчёты</h2>
      {rows.map((row, i) => {
        const current = new Date(row.submittedAt);
        const stamp = new Intl.DateTimeFormat('ru-RU', {
          timeZone: row.timezone,
          dateStyle: 'short',
          timeStyle: 'short',
        }).format(current);
        const prior = new Set(rows[i - 1]?.corrections.map((item) => item.id));
        return (
          <details className="finance-shift-postings" key={row.id}>
            <summary>
              {stamp} · {signedMoney(row.revenueMinor)}
            </summary>
            <dl className="finance-shift-data">
              <div>
                <dt>Ручная выручка с начала смены</dt>
                <dd>{signedMoney(row.manualRevenueMinor)}</dd>
              </div>
              <div>
                <dt>Поступления по столам с начала смены</dt>
                <dd>{signedMoney(row.receiptsMinor)}</dd>
              </div>
              {row.previousAt && (
                <>
                  <div>
                    <dt>
                      Изменение за{' '}
                      {interval(
                        current,
                        new Date(row.previousAt),
                        row.timezone,
                      )}
                    </dt>
                    <dd>{signedMoney(row.revenueDeltaMinor)}</dd>
                  </div>
                  <div>
                    <dt>Изменение ручной выручки</dt>
                    <dd>{signedMoney(row.manualDeltaMinor)}</dd>
                  </div>
                  <div>
                    <dt>Изменение поступлений по столам</dt>
                    <dd>{signedMoney(row.receiptsDeltaMinor)}</dd>
                  </div>
                </>
              )}
            </dl>
            <details>
              <summary>Сохранённые показатели</summary>
              <dl className="finance-shift-data">
                {row.people && (
                  <>
                    <div>
                      <dt>Женщины</dt>
                      <dd>{row.people.women}</dd>
                    </div>
                    <div>
                      <dt>Мужчины</dt>
                      <dd>{row.people.men}</dd>
                    </div>
                    <div>
                      <dt>Отказы</dt>
                      <dd>{row.people.rejected}</dd>
                    </div>
                  </>
                )}
                {row.bracelets?.map((item) => (
                  <div key={item.id}>
                    <dt>{item.name}</dt>
                    <dd>{item.count ?? 'Не указано'}</dd>
                  </div>
                ))}
                {row.articles?.map((item) => (
                  <div key={item.id}>
                    <dt>{item.name}</dt>
                    <dd>
                      {item.reportSource === 'COUNT'
                        ? (item.amountMinor ?? 'Не указано')
                        : signedMoney(item.amountMinor)}
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
            {row.reason && <p>Исправление ручных показателей: {row.reason}</p>}
            {row.corrections
              .filter((item) => !prior.has(item.id))
              .map((item) => (
                <p key={item.id}>
                  Поправка в журнале поступлений: {item.reason}
                </p>
              ))}
          </details>
        );
      })}
    </section>
  );
}
