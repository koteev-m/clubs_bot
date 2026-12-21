import { useEffect, useState } from 'react';
import { useInitData } from '../auth/hooks/useInitData';
import '../guest-cabinet/guest-cabinet.css';

type Booking = { id: string; businessDate: string; status: string };
type Preview = {
  clientId: string;
  clubId: string;
  clubName: string;
  clubDescription?: string;
  appearance: string;
  welcome: string;
  menu: 'CLUB' | 'CLUB_AND_BOOKINGS';
  bookings?: Booking[];
};
type Scope = { entry: string; credential: string; generation: number };
type Snapshot = { scope: Scope; data?: Preview; error?: string };
const entryPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const identifier = /^[1-9][0-9]{0,18}$/;
const date = /^\d{4}-\d{2}-\d{2}$/;
const bookingStatus: Record<string, string> = {
  BOOKED: 'Подтверждена',
  SEATED: 'Гости за столом',
  ARRIVED: 'Приход отмечен',
  ENTRY_UNCONFIRMED: 'Приход не подтверждён',
  WAITING_EXPIRED: 'Время ожидания истекло',
};

export function readPreview(value: unknown): Preview | undefined {
  if (typeof value !== 'object' || !value) return;
  const p = value as Partial<Preview> & Record<string, unknown>;
  if (p.preview !== true || p.publiclyAvailable !== false || p.canBrowseCatalogue !== false ||
    typeof p.clubId !== 'string' || !identifier.test(p.clubId) || typeof p.clientId !== 'string' ||
    !identifier.test(p.clientId) || typeof p.clubName !== 'string' || typeof p.appearance !== 'string' ||
    (p.clubDescription !== undefined && typeof p.clubDescription !== 'string') ||
    typeof p.welcome !== 'string') return;
  if (p.menu === 'CLUB' && p.bookings === undefined) return p as Preview;
  if (p.menu !== 'CLUB_AND_BOOKINGS' || !Array.isArray(p.bookings)) return;
  if (!p.bookings.every(b => b && typeof b.id === 'string' && entryPattern.test(b.id) &&
    typeof b.businessDate === 'string' && date.test(b.businessDate) && Object.hasOwn(bookingStatus, b.status))) return;
  return p as Preview;
}

export default function ManagedGuestPreview({ search, credential }: { search: URLSearchParams; credential: string }) {
  const { refreshEpoch = 0, restoring } = useInitData();
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const entries = search.getAll('entry');
  const entry = entries.length === 1 && entryPattern.test(entries[0]) &&
    [...search.keys()].every(key => key === 'entry' || key === 'mode') ? entries[0] : '';
  const generation = refreshEpoch + attempt;
  const current = Boolean(credential) && snapshot?.scope.entry === entry &&
    snapshot.scope.credential === credential && snapshot.scope.generation === generation ? snapshot : undefined;
  useEffect(() => {
    if (!entry || !credential) return;
    const abort = new AbortController();
    const scope = { entry, credential, generation };
    void (async () => {
      try {
        const response = await fetch('/api/managed-guest/' + entry, {
          signal: abort.signal, headers: { 'X-Telegram-Init-Data': credential }, cache: 'no-store', credentials: 'omit',
        });
        const data = response.ok ? readPreview(await response.json()) : undefined;
        if (abort.signal.aborted) return;
        setSnapshot(data ? { scope, data } : {
          scope, error: [401, 403, 404].includes(response.status) ?
            'Предпросмотр недоступен для этого подключения.' : 'Не удалось проверить предпросмотр.',
        });
      } catch {
        if (!abort.signal.aborted) setSnapshot({ scope, error: 'Не удалось проверить предпросмотр.' });
      }
    })();
    return () => abort.abort();
  }, [entry, credential, generation]);
  const preview = current?.data;
  const problem = !entry ? 'Проверьте ссылку предпросмотра.' :
    !credential && !restoring ? 'Откройте ссылку из тестового гостевого входа.' : current?.error;

  return <main className="gc-shell gc-directory" lang="ru">
    <header className="gc-header">
      <p className="gc-muted">Закрытый предпросмотр</p>
      <h1>{preview?.clubName ?? 'Гостевой кабинет'}</h1>
    </header>
    {problem && <section className="gc-card" role="alert">
      <p>{problem}</p>
      {entry && credential && <button className="gc-secondary" onClick={() => setAttempt(n => n + 1)}>Проверить снова</button>}
    </section>}
    {!problem && !preview && <p role="status">Проверяем подключение…</p>}
    {preview && <ManagedGuestDetails preview={preview} refresh={() => setAttempt(n => n + 1)} />}
  </main>;
}

export function ManagedGuestDetails({ preview, refresh }: { preview: Preview; refresh: () => void }) {
  return <>
      <section className="gc-card" aria-label="Информация о клубе">
        {preview.clubDescription && <p>{preview.clubDescription}</p>}
        {preview.appearance && preview.appearance !== preview.clubDescription && <p>{preview.appearance}</p>}
        <p>{preview.welcome || 'Добро пожаловать!'}</p>
      </section>
      {preview.bookings && <section className="gc-card">
        <h2>Мои брони</h2>
        {preview.bookings.length === 0 && <p>Нет действующих броней.</p>}
        {preview.bookings.map(booking => <div className="gc-row" key={booking.id} data-booking-id={booking.id}>
          <time dateTime={booking.businessDate}>{booking.businessDate.split('-').reverse().join('.')}</time>
          <span>{bookingStatus[booking.status]}</span>
        </div>)}
      </section>}
      <div><button className="gc-secondary" onClick={refresh}>Обновить данные</button></div>
  </>;
}
