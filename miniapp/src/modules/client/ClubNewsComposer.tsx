import { useEffect, useState } from 'react';
import { CommandState, RemoteState, Shell } from './OnboardingShared';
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

  function reset() {
    setPreview(undefined); approve(false); setReceipt(undefined); setStatusError(false); prepare.reset(); confirm.reset();
  }

  async function refreshReceipt(id: string) {
    setStatusError(false);
    try {
      const value = await onboardingRequest<Receipt>(credential, path + '/receipt/' + id);
      setReceipt(old => old?.id === id ? value : old);
    } catch { setStatusError(true); }
  }

  const content = <>
    <section className="po-card ob-card">
      <h2>Уведомление о публикации</h2>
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
    {preview && <section className="po-card ob-card">
      <h2>Предпросмотр</h2>
      <p>{preview.club} · {clubNewsTopics.find(item => item.id === preview.topic)?.label}</p>
      <p style={{ whiteSpace: 'pre-line' }}>{preview.text}</p>
      <p>Подписчиков на момент предпросмотра: {preview.audience}</p>
      <p>До одного сообщения от клуба за 24 часа. Тихие часы, отписки и публикация проверяются перед отправкой.</p>
      <label style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', minHeight: '2.75rem' }}>
        <input type="checkbox" checked={approval} disabled={pending || Boolean(receipt)}
          onChange={event => approve(event.target.checked)} />
        <span>Подтверждаю отправку уведомления</span>
      </label>
      <button type="button" className="ob-button ob-primary" disabled={!approval || pending || Boolean(receipt)}
        onClick={() => confirm.run(path + '/confirm', { id: preview.id }, setReceipt)}>
        Подтвердить постановку в очередь
      </button>
      <CommandState command={{ ...confirm, success: false }} />
      {receipt && <div>
        <p role="status">Всего: {receipt.total} · Ожидают: {receipt.statuses.QUEUED} · Отправляются: {receipt.statuses.SENDING}</p>
        <p>Принято Telegram: {receipt.statuses.SENT} · Ошибка: {receipt.statuses.FAILED} · Неизвестно: {receipt.statuses.UNKNOWN} · Пропущено: {receipt.statuses.SKIPPED}</p>
        <button className="ob-button" onClick={() => void refreshReceipt(receipt.id)}>Обновить статус доставки</button>
        {statusError && <p role="alert">Не удалось обновить статус доставки.</p>}
      </div>}
    </section>}
  </>;
  return embedded ? content : <Shell title="Новости клуба" back={back} backDisabled={pending}>{content}</Shell>;
}
