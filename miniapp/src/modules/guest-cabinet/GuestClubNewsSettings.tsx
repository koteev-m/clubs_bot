import { useEffect, useRef, useState } from 'react';
import { CalendarDays, Camera, ChevronLeft, Music2 } from 'lucide-react';
import axios from 'axios';
import { useNoticeLeaveGuard } from '../../shared/noticeNavigation';
import { RewardPreferences } from '../season/rewards/RewardGuest';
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

const topicIcons = { EVENTS: CalendarDays, PHOTOS: Camera, MUSIC: Music2 };

export function GuestClubNewsSettings({ club, name, zone, request, enabled, back, rewards }: {
  rewards?: boolean;
  club: string; name: string; zone: string; request: ReturnType<typeof guestApi>; enabled: boolean; back: () => void;
}) {
  const [saved, setSaved] = useState<Preference>();
  const [topics, setTopics] = useState<NewsTopic[]>([]);
  const [quiet, setQuiet] = useState<'no' | 'yes' | ''>('');
  const [start, setStart] = useState('23:00');
  const [end, setEnd] = useState('09:00');
  const [error, setError] = useState('');
  const [needsReload, setNeedsReload] = useState(false);
  const [status, setStatus] = useState('');
  const [reading, setReading] = useState(true);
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
    setError(''); setReading(true); setStatus('');
    void request<Preference>(path, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) {
        if (installedVersion.current !== value.version) restore(value);
        setNeedsReload(false); setReading(false);
      }
    }, () => {
      if (!controller.signal.aborted) { setReading(false); setNeedsReload(true); setError('Не удалось загрузить подписки.'); }
    });
    return () => { controller.abort(); write.current?.abort(); write.current = undefined; setBusy(false); };
  }, [path, request, enabled, attempt]);

  const locked = busy || reading || !enabled || needsReload;
  const windowInvalid = quiet === 'yes' && (!start || !end || start === end);
  const dirty = saved && (topics.length !== saved.topics.length || topics.some(id => !saved.topics.includes(id)) ||
    (topics.length > 0 && (quiet === 'yes'
      ? minutes(start) !== saved.quietStart || minutes(end) !== saved.quietEnd
      : saved.quietStart != null)));
  useNoticeLeaveGuard(() => ({ pending: busy, dirty: Boolean(dirty) }));
  const canSave = !locked && dirty && (!topics.length || (quiet && !windowInvalid));

  async function save(next: NewsTopic[]) {
    if (!saved || locked || write.current || (next.length ? !canSave : !saved.topics.length)) return;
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
    <p><strong>{name}</strong> · до одного сообщения за 24 часа</p>
    <p className="gc-muted">Подтверждения и отмены брони не зависят от подписки и тихих часов.</p>
    {reading && <p role="status">Загружаем подписки…</p>}
    {error && <p role="alert">{error} <button className="gc-link" onClick={() => {
      installedVersion.current = undefined; setReading(true); retry(n => n + 1);
    }}>Обновить</button></p>}
    {saved && <form onSubmit={event => { event.preventDefault(); if (canSave) void save(topics); }}
      onChange={() => { setStatus(''); setError(''); }}>
      <fieldset disabled={locked}>
        <legend>Что получать</legend>
        {clubNewsTopics.map(({ id, label }) => {
          const Icon = topicIcons[id];
          return <label className="gc-news-option" key={id}>
            <Icon size={19} aria-hidden="true" />
            {label}
            <input type="checkbox" checked={topics.includes(id)}
              onChange={event => setTopics(event.target.checked ? [...topics, id] : topics.filter(topic => topic !== id))} />
          </label>;
        })}
      </fieldset>
      {!!topics.length && <fieldset disabled={locked}>
        <legend>Когда получать</legend>
        <div className="gc-news-options">
          <label><input type="radio" name="quiet" checked={quiet === 'no'} onChange={() => setQuiet('no')} />Без тихих часов</label>
          <label><input type="radio" name="quiet" checked={quiet === 'yes'} onChange={() => setQuiet('yes')} />Тихие часы</label>
        </div>
        <p className="gc-muted">Тихие часы указаны по времени клуба · {zone}</p>
        {quiet === 'yes' && <>
          <div className="gc-news-hours">
            <label>С <input type="time" required value={start} onChange={event => setStart(event.target.value)} /></label>
            <label>До <input type="time" required value={end} onChange={event => setEnd(event.target.value)} /></label>
          </div>
          {windowInvalid
            ? <p role="alert">Укажите разное время начала и окончания.</p>
            : <p className="gc-muted" aria-live="polite">Без новостей · {start}–{end}{start > end && ' (до следующего дня)'}</p>}
        </>}
      </fieldset>}
      {status && <p role="status" className="gc-news-result">{status}</p>}
      {!status && !locked && !error && <p className="gc-muted" role="status">
        {dirty ? (topics.length && !quiet ? 'Выберите режим тихих часов.' : 'Изменения ещё не сохранены.')
          : saved.topics.length ? 'Подписка активна' : 'Вы пока не подписаны на новости.'}
      </p>}
      <button className="gc-primary" disabled={!canSave}>
        {busy ? 'Сохраняем…' : 'Сохранить подписки'}
      </button>
      {saved.topics.length > 0 && <button type="button" className="gc-secondary" disabled={locked}
        onClick={() => void save([])}>Отключить все новости клуба</button>}
    </form>}
    {enabled && rewards && <RewardPreferences request={request} club={club} />}
  </section>;
}
