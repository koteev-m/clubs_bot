import { WorkPage } from './WorkPage';
import { useEffect, useState } from 'react';
import './ClubNewsComposer.css';
import { CommandState, RemoteState, } from './OnboardingShared';
import { onboardingRequest } from './onboarding.api';
import { useCommand, useRemote } from './onboarding.hooks';
import { clubNewsTopics, type NewsTopic } from '../../shared/clubNews';

export type MusicNewsTarget = { id: string; title: string; revision: string };

type Material = { id: string; title: string };
type Receipt = { id: string; total: number; statuses: Record<'QUEUED' | 'SENDING' | 'SENT' | 'FAILED' | 'UNKNOWN' | 'SKIPPED', number> };
type Preview = { id: string; club: string; topic: NewsTopic; text: string; audience: number; expiresAt: string };

export function ClubNewsComposer({ credential, club, back, reportPending, music, embedded = false, topics }: {
  credential: string; club: string; back: () => void; reportPending: (value: boolean) => void; music?: MusicNewsTarget; embedded?: boolean; topics?: readonly NewsTopic[];
}) {
  const [topic, setTopic] = useState<NewsTopic>(music ? 'MUSIC' : topics?.[0] ?? 'EVENTS');
  const [material, pick] = useState(music?.id ?? '');
  const [preview, setPreview] = useState<Preview>();
  const [approval, approve] = useState(false);
  const [expired, setExpired] = useState(false);
  const [receipt, setReceipt] = useState<Receipt>();
  const [statusError, setStatusError] = useState(false);
  const path = '/api/client/clubs/' + club + '/news';
  const catalog = useRemote<{ items: Material[] }>(credential, path + '/' + topic);
  const prepare = useCommand<Preview>(credential);
  const confirm = useCommand<Receipt>(credential);
  const pending = prepare.blocked || confirm.blocked;
  const targeted = music && topic === 'MUSIC' && material === music.id ? music : undefined;
  const options = catalog.data?.items ?? [];

  useEffect(() => {
    reportPending(pending);
    return () => reportPending(false);
  }, [pending, reportPending]);

  useEffect(() => {
    if (!preview || receipt) return;
    const expire = () => { setExpired(true); approve(false); };
    const deadline = Date.parse(preview.expiresAt);
    const remaining = deadline - Date.now();
    if (!(remaining > 0)) { expire(); return; }
    const timer = window.setTimeout(expire, remaining);
    const check = () => { if (Date.now() >= deadline) expire(); };
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [preview, receipt]);

  function reset() {
    setExpired(false);
    setPreview(undefined); approve(false); setReceipt(undefined); setStatusError(false); prepare.reset(); confirm.reset();
  }

  async function refreshReceipt(id: string) {
    setStatusError(false);
    try {
      const value = await onboardingRequest<Receipt>(credential, path + '/receipt/' + id);
      setReceipt(old => old?.id === id ? value : old);
    } catch { setStatusError(true); }
  }

  const noAudience = !preview?.audience;
  const locked = pending || Boolean(receipt) || expired || noAudience;
  const content = <>
    <section className="po-card ob-card">
      <h2>Уведомление о публикации</h2>
      <p>Выберите материал. Сначала вы увидите текст и число подписчиков. Отправку нужно подтвердить отдельно.</p>
      <label className="ob-field">Тема
        <select value={topic} disabled={pending} onChange={event => {
          setTopic(event.target.value as NewsTopic); pick(''); reset();
        }}>{clubNewsTopics.filter(item => !topics || topics.includes(item.id)).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
      </label>
      <RemoteState {...catalog} />
      {(catalog.data || targeted) && <label className="ob-field">Опубликованный материал
        <select value={material} disabled={pending} onChange={event => { pick(event.target.value); reset(); }}>
          <option value="">Выберите материал</option>
          {targeted && !options.some(item => item.id === targeted.id) && <option value={targeted.id}>{targeted.title}</option>}
          {options.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}
        </select>
      </label>}
      {!targeted && catalog.data?.items.length === 0 && <p>В этой теме пока нет опубликованных материалов.</p>}
      <button type="button" className="ob-button" disabled={!material || pending || (!targeted && !options.some(i => i.id === material))}
        onClick={() => {
          reset();
          prepare.run(path + '/preview', {
            topic, material, ...(targeted ? { expectedMusicRevision: targeted.revision } : {}),
          }, setPreview);
        }}>Предпросмотр</button>
      <CommandState command={{ ...prepare, success: false }} />
    </section>
    {preview && <section className="po-card ob-card ob-news-preview">
      <h2>{receipt ? 'Доставка' : 'Предпросмотр'}</h2>
      <p className="ob-news-message">{preview.text}</p>
      <p>Подписчиков на момент предпросмотра: {preview.audience}</p>
      {!receipt && <p className="ob-news-caption">Не чаще раза в сутки. Перед отправкой проверим подписку, публикацию и тихие часы гостя.</p>}
      {!receipt && noAudience && <p role="status">На эту тему пока никто не подписан.</p>}
      {!receipt && !confirm.blocked && expired && <p role="alert">Предпросмотр устарел. Нажмите «Предпросмотр» ещё раз.</p>}
      {!receipt && <>
        <label>
          <input type="checkbox" checked={approval} disabled={locked}
            onChange={event => approve(event.target.checked)} />
          <span>Подтверждаю отправку уведомления</span>
        </label>
        <button type="button" className="ob-button ob-primary" disabled={!approval || locked}
          onClick={() => {
            if (!(Date.parse(preview.expiresAt) > Date.now())) { setExpired(true); approve(false); return; }
            confirm.run(path + '/confirm', { id: preview.id }, setReceipt);
          }}>
          Подтвердить постановку в очередь
        </button>
        <CommandState command={{ ...confirm, success: false }} />
      </>}
      {receipt && <div className="ob-news-delivery">
        <p>{receipt.id === preview.id ? 'Постановка в очередь подтверждена.' : 'Эта публикация уже была в очереди. Повторной отправки нет.'}</p>
        <div className="ob-news-counts" role="status">
          <span>Всего: {receipt.total}</span>
          <span>Ожидают: {receipt.statuses.QUEUED}</span>
          <span>Отправляются: {receipt.statuses.SENDING}</span>
          <span>Принято Telegram: {receipt.statuses.SENT}</span>
          <span>Ошибка: {receipt.statuses.FAILED}</span>
          <span>Неизвестно: {receipt.statuses.UNKNOWN}</span>
          <span>Пропущено: {receipt.statuses.SKIPPED}</span>
        </div>
        <button className="ob-button" onClick={() => void refreshReceipt(receipt.id)}>Обновить статус доставки</button>
        {statusError && <p role="alert">Не удалось обновить статус доставки.</p>}
      </div>}
    </section>}
  </>;
  return embedded ? content : <WorkPage title="Новости клуба" back={back} backDisabled={pending}>{content}</WorkPage>;
}
