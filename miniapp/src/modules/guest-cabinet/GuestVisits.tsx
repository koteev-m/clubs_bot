import { useEffect, useState } from 'react';
import { Award, CalendarDays } from 'lucide-react';
import { guestError, type guestApi } from './guest-api';

export interface GuestVisit {
  id: string;
  club: string;
  nightId: string;
  businessDate: string;
  arrivedAt: string;
  timeZone: string;
}

type VisitPage = { visits: GuestVisit[]; next?: string };
type Progress = {
  startsOn: string;
  stamps: number;
  firstVisitOn: string | null;
  firstEarlyOn: string | null;
};

const nightDate = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});

export function programDate(value: string) {
  return nightDate.format(new Date(value + 'T00:00:00Z'));
}

type GuestProgramAccess = { root: string; request: ReturnType<typeof guestApi>; enabled?: boolean };

export function GuestVisits({ root, request, enabled = true }: GuestProgramAccess) {
  const [visits, setVisits] = useState<GuestVisit[]>([]);
  const [next, setNext] = useState<string>();
  const [cursor, setCursor] = useState<string>();
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [revision, retry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setError('');
    setLoaded(false);
    void request<VisitPage>(root + '/visits' + (cursor ? '?before=' + encodeURIComponent(cursor) : ''), { signal: controller.signal })
      .then((page) => {
        if (controller.signal.aborted) return;
        setVisits((previous) => cursor ? [...previous, ...page.visits.filter((visit) =>
          !previous.some(({ id }) => id === visit.id))] : page.visits);
        setNext(page.next);
        setLoaded(true);
      }, (reason) => {
        if (!controller.signal.aborted) setError(guestError(reason));
      });
    return () => controller.abort();
  }, [cursor, enabled, request, revision, root]);
  return <section className="gc-card gc-program-card">
    {visits.length > 0 && <ul className="gc-program-list" aria-label="Подтверждённые посещения">
      {visits.map((item) => <li key={item.id}>
        <CalendarDays aria-hidden="true" />
        <div><strong>{item.club}</strong><p className="gc-muted">{programDate(item.businessDate)}</p></div>
      </li>)}
    </ul>}
    {loaded && visits.length === 0 && <p>Здесь появятся подтверждённые посещения клуба.</p>}
    {!loaded && !error && <p role="status">Загружаем посещения…</p>}
    {loaded && next && <button className="gc-secondary" onClick={() => setCursor(next)}>Показать ещё</button>}
    {error && <><p role="alert">{error}</p><button className="gc-back" onClick={() => retry((value) => value + 1)}>Повторить</button></>}
  </section>;
}

export function GuestLoyalty({ root, request, enabled = true }: GuestProgramAccess) {
  const [progress, setProgress] = useState<Progress>();
  const [error, setError] = useState('');
  const [revision, retry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setError('');
    void request<Progress>(root + '/loyalty', { signal: controller.signal }).then(
      (value) => { if (!controller.signal.aborted) setProgress(value); },
      (reason) => { if (!controller.signal.aborted) setError(guestError(reason)); },
    );
    return () => controller.abort();
  }, [enabled, request, revision, root]);
  return <section className="gc-card gc-program-card">
    {!progress && !error && <p role="status">Загружаем достижения…</p>}
    {error && <><p role="alert">{error}</p><button className="gc-back" onClick={() => retry((value) => value + 1)}>Повторить</button></>}
    {progress && <>
      <div className="gc-stamp-total"><strong>{progress.stamps}</strong><span>Штампы клуба</span></div>
      <p className="gc-muted">С {programDate(progress.startsOn)} действует программа клуба. Один штамп за подтверждённый вход за ночь.</p>
      <h2>Достижения</h2>
      {progress.firstVisitOn || progress.firstEarlyOn ? <ul className="gc-program-list">
        {progress.firstVisitOn && <li><Award aria-hidden="true" /><div><strong>Первый визит</strong><p className="gc-muted">{programDate(progress.firstVisitOn)}</p></div></li>}
        {progress.firstEarlyOn && <li><Award aria-hidden="true" /><div><strong>Первый ранний приход</strong><p className="gc-muted">{programDate(progress.firstEarlyOn)}</p></div></li>}
      </ul> : <p>Достижения появятся после первого подтверждённого посещения.</p>}
    </>}
  </section>;
}
