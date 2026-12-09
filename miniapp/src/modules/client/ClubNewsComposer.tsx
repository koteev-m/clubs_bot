import { useEffect, useState } from 'react';
import { CommandState, RemoteState, Shell } from './OnboardingShared';
import { onboardingRequest } from './onboarding.api';
import { useCommand, useRemote } from './onboarding.hooks';
import { clubNewsTopics, type NewsTopic } from '../../shared/clubNews';

type Material = { id: string; title: string };
type Receipt = { id: string; total: number; statuses: Record<'QUEUED' | 'SENDING' | 'SENT' | 'FAILED' | 'UNKNOWN' | 'SKIPPED', number> };
type Preview = { id: string; club: string; topic: NewsTopic; text: string; audience: number; expiresAt: string };

export function ClubNewsComposer({ credential, club, back, reportPending }: {
  credential: string; club: string; back: () => void; reportPending: (value: boolean) => void;
}) {
  const [topic, setTopic] = useState<NewsTopic>('EVENTS');
  const [material, pick] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [approval, approve] = useState(false);
  const [receipt, setReceipt] = useState<Receipt>();
  const [statusError, setStatusError] = useState(false);
  const path = '/api/client/clubs/' + club + '/news';
  const catalog = useRemote<{ items: Material[] }>(credential, path + '/' + topic);
  const prepare = useCommand<Preview>(credential);
  const confirm = useCommand<Receipt>(credential);
  const pending = prepare.blocked || confirm.blocked;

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

  return <Shell title="Новости клуба" back={back} backDisabled={pending}>
    <section className="po-card ob-card">
      <h2>Уведомление о публикации</h2>
      <label className="ob-field">Тема
        <select value={topic} disabled={pending} onChange={event => {
          setTopic(event.target.value as NewsTopic); pick(''); reset();
        }}>{clubNewsTopics.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
      </label>
      <RemoteState {...catalog} />
      {catalog.data && <label className="ob-field">Опубликованный материал
        <select value={material} disabled={pending} onChange={event => { pick(event.target.value); reset(); }}>
          <option value="">Выберите материал</option>
          {catalog.data.items.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}
        </select>
      </label>}
      {catalog.data?.items.length === 0 && <p>В этой теме пока нет опубликованных материалов.</p>}
      <button type="button" className="ob-button" disabled={!material || pending || !catalog.data?.items.some(i => i.id === material)}
        onClick={() => {
          reset();
          prepare.run(path + '/preview', { topic, material }, setPreview);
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
  </Shell>;
}
