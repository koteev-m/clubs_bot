import { useCallback, useEffect, useMemo, useState } from 'react';
import { guestApi, guestError } from '../guest-cabinet/guest-api';
import { programDate, type GuestVisit } from '../guest-cabinet/GuestVisits';
import { clubLocalTime } from '../../shared/booking-time';
import { wallTimeOptions } from './calendar';

type StaffVisit = GuestVisit & { name: string | null; version: string; voided: boolean; early: boolean };
type Correction = { visit: StaffVisit; action: 'void' | 'restore' | 'adjust'; reason: string; time: string };

export function GuestVisitStaff({ clubId, credential }: { clubId: string; credential: string }) {
  const request = useMemo(() => guestApi(credential), [credential]);
  const root = '/api/guest-program/staff/clubs/' + clubId + '/visits';
  const [date, setDate] = useState('');
  const [before, setBefore] = useState('');
  const [next, setNext] = useState<string>();
  const [visits, setVisits] = useState<StaffVisit[]>();
  const [correction, setCorrection] = useState<Correction>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setVisits(undefined);
    const query = new URLSearchParams();
    if (date) query.set('date', date);
    if (before) query.set('before', before);
    void request<{ visits: StaffVisit[]; next?: string }>(root + '?' + query, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) {
          setVisits(data.visits);
          setNext(data.next);
        }
      },
        (failure) => { if (!controller.signal.aborted) setError(guestError(failure)); });
    return () => controller.abort();
  }, [before, date, root, request, revision]);

  const save = async () => {
    if (!correction || busy || !correction.reason.trim()) return;
    let arrivedAt: string | undefined;
    if (correction.action === 'adjust') {
      const [day, time] = correction.time.split('T');
      const options = time ? wallTimeOptions(day, time, correction.visit.timeZone) : [];
      if (options.length !== 1) {
        setError('Укажите однозначное время приезда по местному времени клуба.');
        return;
      }
      [arrivedAt] = options;
    }
    setBusy(true);
    setError('');
    try {
      await request(root + '/' + correction.visit.id + '/correction', { method: 'POST', data: {
        version: correction.visit.version, action: correction.action, reason: correction.reason,
        ...(arrivedAt ? { arrivedAt } : {}),
      } });
      setCorrection(undefined);
      reload((value) => value + 1);
    } catch (failure) {
      setError(guestError(failure));
    } finally {
      setBusy(false);
    }
  };

  return <section className="po-card ob-card">
    <h2>Подтверждённые посещения</h2>
    <label>Дата клубной ночи<input type="date" value={date} disabled={busy} onChange={(event) => {
      setDate(event.target.value);
      setBefore('');
      setCorrection(undefined);
    }} /></label>
    {error && <><p role="alert">{error}</p>{!correction && <button className="ob-button" onClick={() => reload((value) => value + 1)}>Обновить</button>}</>}
    {!visits && !error && <p role="status">Загружаем посещения…</p>}
    {visits?.length === 0 && <p>Посещений за выбранный период нет.</p>}
    {visits?.map((visit) => <article className="ob-card" key={visit.id}>
      <h3>{visit.name || 'Гость клуба'}</h3>
      <p>{programDate(visit.businessDate)} · {clubLocalTime(visit.arrivedAt, visit.timeZone).replace('T', ' ')}
        {visit.voided ? ' · Отметка аннулирована' : visit.early ? ' · Ранний приход' : ''}</p>
      {correction?.visit.id !== visit.id ? <button type="button" className="ob-button" disabled={busy} onClick={() =>
        setCorrection({ visit, action: visit.voided ? 'restore' : 'void', reason: '', time: clubLocalTime(visit.arrivedAt, visit.timeZone) })
      }>Исправить отметку</button> : <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label>Действие<select value={correction.action} disabled={busy} onChange={(event) =>
          setCorrection({ ...correction, action: event.target.value as Correction['action'] })
        }>
          {visit.voided ? <option value="restore">Восстановить отметку</option> : <>
            <option value="void">Аннулировать ошибочную отметку</option>
            <option value="adjust">Исправить время входа</option>
          </>}
        </select></label>
        {correction.action === 'adjust' && <label>Фактический вход по времени клуба
          <input type="datetime-local" value={correction.time} required onChange={(event) => setCorrection({ ...correction, time: event.target.value })} />
        </label>}
        <label>Причина исправления<textarea value={correction.reason} required maxLength={300} rows={2}
          onChange={(event) => setCorrection({ ...correction, reason: event.target.value })} /></label>
        <button className="ob-button" disabled={busy || !correction.reason.trim()}>Сохранить исправление</button>
        <button className="ob-button" type="button" disabled={busy} onClick={() => setCorrection(undefined)}>Отмена</button>
      </form>}
    </article>)}
    {visits && <div className="ob-actions">
      {before && <button className="ob-button" disabled={busy || Boolean(correction)} onClick={() => setBefore('')}>К последним</button>}
      {next && <button className="ob-button" disabled={busy || Boolean(correction)} onClick={() => setBefore(next)}>Более ранние отметки</button>}
    </div>}
  </section>;
}

export function GuestLoyaltyStaff({ clubId, credential }: { clubId: string; credential: string }) {
  const request = useMemo(() => guestApi(credential), [credential]);
  const root = '/api/guest-program/staff/clubs/' + clubId + '/loyalty';
  const [saved, setSaved] = useState<string | null>();
  const [date, setDate] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const apply = useCallback(({ startsOn }: { startsOn: string | null }) => {
    setSaved(startsOn);
    setDate(startsOn ?? '');
  }, []);
  const [revision, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void request<{ startsOn: string | null }>(root, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) apply(data); },
        (failure) => { if (!controller.signal.aborted) setError(guestError(failure)); });
    return () => controller.abort();
  }, [apply, request, revision, root]);

  async function configure() {
    if (busy || !date || saved === undefined || date === saved) return;
    setBusy(true);
    setError('');
    try {
      apply(await request(root, { method: 'POST', data: { startsOn: date, expectedStartsOn: saved } }));
    } catch (failure) {
      setError(guestError(failure));
    } finally {
      setBusy(false);
    }
  }

  return <section className="po-card ob-card">
    <h2>Лояльность клуба</h2>
    <p>С этой клубной даты подтверждённые посещения дают штампы и достижения.</p>
    {error && <><p role="alert">{error}</p><button className="ob-button" onClick={() => reload((value) => value + 1)}>Обновить</button></>}
    {saved === undefined && !error && <p role="status">Загружаем настройки…</p>}
    {saved !== undefined && <form onSubmit={(event) => { event.preventDefault(); void configure(); }}>
      <label>Дата запуска<input type="date" required value={date} onChange={(event) => setDate(event.target.value)} /></label>
      <button className="ob-button" disabled={busy || !date || date === saved}>Сохранить дату</button>
    </form>}
  </section>;
}
