import { useEffect, useRef, useState } from 'react';
import { commandKey } from '../../shared/api/commandKey';
import { ChevronLeft } from 'lucide-react';
import {
  ticketTopicLabels, ticketTopics, ticketStatusLabels, type TicketTopic, type TicketStatus,
  type GuestSupportTicketThread, type SupportTicketSummary, type SupportTicketResponse,
} from '../guest/api/support.api';
import { dates, shortDate, time } from './guest-format';
import { guestError, supportRoot, type guestApi } from './guest-api';

export function GuestQuestions({
  request, club, ticket, zone, open, back, canCreate, context, enabled = true,
}: {
  request: ReturnType<typeof guestApi>;
  club: string;
  zone: string;
  canCreate: boolean;
  ticket?: string;
  context?: string;
  enabled?: boolean;
  open: (id: string) => void;
  back: () => void;
}) {
  const [tickets, setTickets] = useState<SupportTicketSummary[]>();
  const [thread, setThread] = useState<GuestSupportTicketThread>();
  const [topic, setTopic] = useState<TicketTopic>('booking');
  const [text, setText] = useState('');
  const [compose, setCompose] = useState(Boolean(context && canCreate && !ticket));
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const pending = useRef<{ request: string; key: string }>();
  const root = `${supportRoot}/${club}/tickets`;
  const prefix = !ticket && context ? context + '\n\n' : '';
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const fail = (error: unknown) => { if (!signal.aborted) setError(guestError(error)); };
    if (ticket) {
      request<GuestSupportTicketThread>(`${root}/my/${ticket}`, { signal })
        .then((value) => { if (!signal.aborted) setThread(value); }, fail);
    } else {
      request<SupportTicketSummary[]>(root + '/my', { signal })
        .then((value) => { if (!signal.aborted) setTickets(value); }, fail);
    }
    return () => controller.abort();
  }, [enabled, request, root, ticket, revision]);

  async function send() {
    if (busy.current || !text.trim()) return;
    busy.current = true;
    setSaving(true);
    setError('');
    const path = ticket ? `${root}/${ticket}/messages` : root;
    const data = ticket ? { text } : { clubId: Number(club), topic, text: prefix + text };
    const signature = JSON.stringify({ path, data });
    if (pending.current?.request !== signature) pending.current = { request: signature, key: commandKey() };
    const key = pending.current.key;
    try {
      if (ticket) {
        await request(path, { method: 'POST', data, key });
        setRevision((value) => value + 1);
      } else {
        const created = await request<SupportTicketResponse>(path, { method: 'POST', data, key });
        open(String(created.id));
      }
      pending.current = undefined;
      setText('');
    } catch (error) {
      setError(guestError(error));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const status = (key: string) => ticketStatusLabels[key as TicketStatus] ?? key;
  return <section className="gc-card gc-questions">
    <button className="gc-back" onClick={back}><ChevronLeft aria-hidden="true" />{ticket ? 'К обращениям' : 'Назад'}</button>
    {error && <p role="alert">{error} <button onClick={() => { setError(''); setRevision((value) => value + 1); }}>Обновить</button></p>}
    {thread && <>
      <div className="gc-thread-heading"><h2>{ticketTopicLabels[thread.ticket.topic]}</h2><span className="gc-status">{status(thread.ticket.status)}</span></div>
      <ol className="gc-thread">
        {thread.messages.map((message) => <li key={message.id} data-own={message.senderType === 'guest'}>
          <div className="gc-message-head">
            <strong>{message.senderType === 'guest' ? 'Вы' : 'Клуб'}</strong>
            <time dateTime={message.createdAt}>{shortDate(message.createdAt, zone)} · {time(message.createdAt, zone)}</time>
          </div>
          <p>{message.text}</p>
        </li>)}
      </ol>
      {thread.ticket.status === 'closed' && <p>Обращение закрыто. Для нового вопроса создайте обращение.</p>}
    </>}
    {ticket && !thread && !error && <p role="status">Загружаем переписку…</p>}
    {!ticket && <>
      {!compose && canCreate && <button className="gc-primary" onClick={() => setCompose(true)}>Написать клубу</button>}
      {!canCreate && <p>Новые обращения в клуб сейчас недоступны.</p>}
      {tickets?.map((item) => <button className="gc-row" key={item.id} onClick={() => open(String(item.id))}>
        <strong>{ticketTopicLabels[item.topic]}</strong>
        <span>{status(item.status)} · {dates(item.updatedAt, zone)}</span>
      </button>)}
      {tickets?.length === 0 && <p>У вас пока нет обращений.</p>}
      {!tickets && !error && <p role="status">Загружаем обращения…</p>}
    </>}
    {(compose || (thread && thread.ticket.status !== 'closed')) && <form onSubmit={(event) => { event.preventDefault(); void send(); }}>
      {compose && <>
        {context && <p className="gc-compose-context">{context}</p>}
        <label>Тема
          <select value={topic} onChange={(event) => setTopic(event.target.value as TicketTopic)}>
            {ticketTopics.map((item) => <option value={item} key={item}>{ticketTopicLabels[item]}</option>)}
          </select>
        </label>
      </>}
      <label>Сообщение
        <textarea value={text} rows={2} required maxLength={2000 - prefix.length} onChange={(event) => setText(event.target.value)} />
      </label>
      <button className="gc-primary" disabled={saving || !text.trim()}>Отправить</button>
    </form>}
  </section>;
}
