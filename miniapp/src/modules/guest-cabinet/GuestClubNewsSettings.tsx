import { useEffect, useRef, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import axios from 'axios';
import { guestApi } from './guest-api';
import { clubNewsTopics, type NewsTopic } from '../../shared/clubNews';
import './GuestClubNewsSettings.css';

type Preference = {
  version: string; topics: NewsTopic[]; quietStart: number | null; quietEnd: number | null;
};

const time = (minutes: number) => [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
const minutes = (value: string) => {
  const [hours, mins] = value.split(':').map(Number);
  return hours * 60 + mins;
};

export function GuestClubNewsSettings({ club, name, request, enabled, back }: {
  club: string; name: string; request: ReturnType<typeof guestApi>; enabled: boolean; back: () => void;
}) {
  const [saved, setSaved] = useState<Preference>();
  const [topics, setTopics] = useState<NewsTopic[]>([]);
  const [quiet, setQuiet] = useState<'no' | 'yes' | ''>('');
  const [start, setStart] = useState('23:00');
  const [end, setEnd] = useState('09:00');
  const [error, setError] = useState('');
  const [needsReload, setNeedsReload] = useState(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  const write = useRef<AbortController>();
  const installedVersion = useRef<string>();
  const path = '/api/guest-club-news/clubs/' + club;

  function restore(value: Preference) {
    installedVersion.current = value.version;
    setSaved(value); setTopics(value.topics);
    setQuiet(value.quietStart != null ? 'yes' : value.version === '0' ? '' : 'no');
    setStart(time(value.quietStart ?? 23 * 60)); setEnd(time(value.quietEnd ?? 9 * 60));
  }

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setError('');
    void request<Preference>(path, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) {
        if (installedVersion.current !== value.version) restore(value);
        setNeedsReload(false);
      }
    }, () => {
      if (!controller.signal.aborted) { setNeedsReload(true); setError('Не удалось загрузить подписки.'); }
    });
    return () => { controller.abort(); write.current?.abort(); write.current = undefined; setBusy(false); };
  }, [path, request, enabled, attempt]);

  async function save(next: NewsTopic[]) {
    if (!saved || !enabled || write.current) return;
    const controller = new AbortController();
    write.current = controller;
    setError(''); setStatus(''); setBusy(true);
    const settings = next.length ? {
      quietMode: quiet === 'yes' ? 'WINDOW' : 'NONE',
      quietStart: quiet === 'yes' ? minutes(start) : null, quietEnd: quiet === 'yes' ? minutes(end) : null,
    } : { quietStart: saved.quietStart, quietEnd: saved.quietEnd };
    try {
      const value = await request<Preference>(path, {
        method: 'PUT', signal: controller.signal, data: { version: saved.version, topics: next, ...settings },
      });
      if (!controller.signal.aborted) { restore(value); setStatus(next.length ? 'Подписки сохранены.' : 'Новости клуба отключены.'); }
    } catch (failure) {
      if (!controller.signal.aborted) {
        const invalid = axios.isAxiosError(failure) && failure.response?.status === 400;
        setNeedsReload(!invalid);
        setError(invalid ? 'Проверьте интервал тихих часов.' :
          'Подтверждение сохранения не получено. Обновите настройки перед повтором.');
      }
    } finally {
      if (write.current === controller) { write.current = undefined; setBusy(false); }
    }
  }

  return <section className="gc-card gc-news-settings">
    <button type="button" className="gc-link" onClick={back}><ChevronLeft size={16} />К профилю</button>
    <p className="gc-muted">{name} · до одного сообщения за 24 часа</p>
    {!saved && !error && <p role="status">Загружаем подписки…</p>}
    {error && <p role="alert">{error} <button className="gc-link" onClick={() => { installedVersion.current = undefined; retry(n => n + 1); }}>Обновить</button></p>}
    {status && <p role="status">{status}</p>}
    {saved && <form onSubmit={event => { event.preventDefault(); void save(topics); }}>
      <fieldset disabled={busy || !enabled || needsReload}>
        <legend>Что получать</legend>
        {clubNewsTopics.map(({ id, label }) => <label className="gc-consent" key={id}>
          <input type="checkbox" checked={topics.includes(id)}
            onChange={event => setTopics(old => event.target.checked ? [...old, id] : old.filter(topic => topic !== id))} />
          {label}
        </label>)}
      </fieldset>
      {!!topics.length && <fieldset disabled={busy || !enabled || needsReload}>
        <legend>Когда получать</legend>
        <p className="gc-muted">Тихие часы указаны по времени клуба</p>
        <label className="gc-consent"><input type="radio" name="quiet" checked={quiet === 'no'} onChange={() => setQuiet('no')} />Без тихих часов</label>
        <label className="gc-consent"><input type="radio" name="quiet" checked={quiet === 'yes'} onChange={() => setQuiet('yes')} />Тихие часы</label>
        {quiet === 'yes' && <div className="gc-news-hours">
          {start && end && <p className="gc-muted" aria-live="polite">{start}–{end}</p>}
          <label>С <input type="time" required value={start} onChange={event => setStart(event.target.value)} /></label>
          <label>До <input type="time" required value={end} onChange={event => setEnd(event.target.value)} /></label>
        </div>}
      </fieldset>}
      <button className="gc-primary" disabled={busy || !enabled || needsReload ||
        (!topics.length && !saved.topics.length) ||
        (!!topics.length && (!quiet || (quiet === 'yes' && (!start || !end || start === end))))}>
        {busy ? 'Сохраняем…' : 'Сохранить подписки'}
      </button>
      {saved.topics.length > 0 && <button type="button" className="gc-secondary" disabled={busy || !enabled || needsReload}
        onClick={() => void save([])}>Отключить все новости клуба</button>}
    </form>}
  </section>;
}
