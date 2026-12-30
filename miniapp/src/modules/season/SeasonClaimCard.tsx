import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Radio, RefreshCw, ScanLine, WifiOff } from 'lucide-react';
import { errorStatus, type guestApi } from '../guest-cabinet/guest-api';
import { clock, moment } from './season';
import './season.css';

type Receipt = {
  state: string;
  method?: 'SCREEN' | 'NFC';
  title?: string;
  event?: string;
  poster?: boolean;
  confirmation?: string;
  already?: boolean;
  extraGoal?: boolean;
  expires?: string;
  deadline?: string;
  now?: string;
  missed?: { title: string; deadline: string }[];
  zone?: string;
};
type Props = {
  club: string;
  ticket: string;
  root: string;
  request: ReturnType<typeof guestApi>;
  enabled: boolean;
  back: () => void;
  passport: () => void;
  backLabel: string;
};

const messages: Record<string, [string, string]> = {
  added: ['Афиша добавлена в коллекцию', 'Игровая отметка сохранена.'],
  collected: ['Афиша уже в коллекции', 'Игровая отметка сохранена. Второй афиши не будет.'],
  counted: ['Отметка уже есть', 'Эта ночь учтена один раз.'],
  marked: ['Отметка сохранена', 'Посмотрите прогресс задания в паспорте.'],
  used: ['Нужно новое касание', 'Этот ответ метки уже использован.'],
  loading: ['Проверяем отметку…', ''],
  denied: ['Паспорт недоступен', 'Откройте Telegram в нужном аккаунте и проверьте доступ в клуб.'],
  unknown: [
    'Ответ не получен',
    'Возможно, отметка уже сохранена. Проверьте результат, когда появится связь.',
  ],
  offline: ['Нет связи', 'Проверьте интернет и попробуйте ещё раз.'],
  expired: ['Переход больше не действует', 'Посмотрите доступные способы в паспорте клуба.'],
  conflict: ['Условия изменились', 'Откройте свежие условия и проверьте их перед подтверждением.'],
  finished: [
    'Задание завершено',
    'Для этого события сейчас нет доступных отметок. Уже собранные афиши сохранены.',
  ],
};
function elapsedNotes({ zone, now, missed }: Receipt) {
  if (!zone || !now || !Number.isFinite(Date.parse(now)) || !missed?.length) return [];
  try {
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: zone });
    return missed.flatMap(({ title, deadline }) => {
      // The server has already compared precise instants. Date.parse rounds
      // the first microseconds after the inclusive cutoff to that same millisecond.
      if (!title || !Number.isFinite(Date.parse(deadline)) || Date.parse(deadline) > Date.parse(now))
        return [];
      const at =
        day.format(new Date(deadline)) === day.format(new Date(now))
          ? 'сегодня в ' + clock(deadline, zone)
          : moment(deadline, zone);
      return [
        <div className="sp-hint" key={title + deadline}>
          Для задания «{title}» срок истёк {at}. Время клуба.
        </div>,
      ];
    });
  } catch {
    // Partial responses from older clients and time zones unavailable on the device.
    return [];
  }
}
export default function SeasonClaimCard({
  club,
  ticket,
  root,
  request,
  enabled,
  back,
  passport,
  backLabel,
}: Props) {
  const [reply, display] = useState<Receipt>({ state: 'loading' });
  const [pending, wait] = useState(false);
  const last = useRef<Receipt>();
  const seq = useRef(0);
  const abandon = useCallback(() => {
    ++seq.current;
  }, []);
  const unknown = useRef(false);
  const operation = useRef<AbortController>();
  const send = useCallback(
    async (action: 'preview' | 'confirm' | 'status') => {
      if (operation.current || !enabled) return;
      const id = ++seq.current;
      const controller = new AbortController();
      operation.current = controller;
      if (action === 'confirm') unknown.current = true;
      wait(true);
      const timer = window.setTimeout(() => controller.abort(), 10000);
      try {
        const call = async (which: string) =>
          request<Receipt>(root + '/passport/claim', {
            method: 'POST',
            signal: controller.signal,
            data: {
              action: which,
              ticket,
              confirmation: which === 'confirm' ? last.current?.confirmation : undefined,
            },
          });
        let data = await call(action);
        if (id !== seq.current) return;
        if (data.state === 'unconfirmed') data = await call('preview');
        if (id !== seq.current) return;
        unknown.current = false;
        if (data.state === 'preview') last.current = data;
        display(data);
      } catch (e) {
        if (id !== seq.current) return;
        const code = errorStatus(e);
        if (code && [401, 403, 404].includes(code)) {
          last.current = undefined;
          unknown.current = false;
          display({ state: 'denied' });
        } else if (code === 409) {
          unknown.current = false;
          display({ state: 'conflict' });
        } else display({ state: unknown.current ? 'unknown' : 'offline' });
      } finally {
        window.clearTimeout(timer);
        if (id === seq.current) {
          operation.current = undefined;
          wait(false);
        }
      }
    },
    [request, root, ticket, enabled],
  );

  useEffect(() => {
    if (enabled) {
      if (unknown.current) display({ state: 'unknown' });
      else void send('preview');
    }
    return () => {
      abandon();
      operation.current?.abort();
      operation.current = undefined;
      wait(false);
    };
  }, [enabled, send, abandon]);

  const { state } = reply;
  const preview = state === 'preview';
  const additional = !!reply.already && !!reply.extraGoal;
  const needsMark = !reply.already || additional;
  const qr = reply.method === 'SCREEN';
  const done = ['added', 'collected', 'counted', 'marked'].includes(state);
  const poster = preview ? reply.poster : state === 'added' || state === 'collected';
  const event = reply.event || last.current?.event || 'Афиша события';
  const [title, detail] =
    state === 'collected' && last.current?.extraGoal && last.current.already
      ? [
          'Отметка сохранена',
          'Для задания «' + last.current.title + '» учтено время подтверждения. Афиша уже в коллекции.',
        ]
      : preview
        ? [
            reply.already
              ? poster
                ? 'Афиша уже в коллекции'
                : 'Отметка уже есть'
              : poster
                ? 'Афиша вечера'
                : reply.title,
            reply.already
              ? additional
                ? 'Для задания «' + reply.title + '» нужна игровая отметка. Учитывается время подтверждения.'
                : poster
                  ? 'Для афиши повтор не нужен. Если хотите, сохраните отдельную игровую отметку за это событие.'
                  : 'Повтор не нужен. Прогресс сохранён.'
              : poster
                ? 'Добавьте афишу в коллекцию сезона.'
                : 'В задании учитывается время подтверждения.',
          ]
        : (messages[state] ?? messages.denied);
  return (
    <section className="sp sp-mark-result" aria-live="polite">
      <button className="gc-back" disabled={pending} onClick={back}>
        ‹ {backLabel}
      </button>
      <div className="sp-box sp-live">
        <div className="sp-row">
          <span className="sp-kicker">{club}</span>
          <div className={'sp-stamp' + (done ? ' done' : '')}>
            {done ? (
              <Check />
            ) : state === 'unknown' || state === 'offline' ? (
              <WifiOff />
            ) : qr ? (
              <ScanLine />
            ) : (
              <Radio />
            )}
          </div>
        </div>
        <h2>{title}</h2>
        {poster && (
          <div className="sp-mini-print">
            <span>Паспорт сезона</span>
            <b>{event}</b>
          </div>
        )}
        {preview && !poster && reply.event && <strong>{reply.event}</strong>}
        {detail && <p>{detail}</p>}
        {preview && elapsedNotes(reply)}
        {preview && reply.deadline && reply.zone && needsMark && (
          <small>
            {poster && !additional ? 'Задание «' + reply.title + '» · ' : 'Время клуба · '}
            до {moment(reply.deadline, reply.zone)} включительно. Если переход истечёт, откройте новый.
          </small>
        )}
        {(preview || done) && (
          <small>Это игра. Штамп и ранний приход учитываются только по личному входу.</small>
        )}
        {preview && needsMark && (
          <button className="gc-primary" disabled={pending} onClick={() => void send('confirm')}>
            {pending ? 'Проверяем…' : poster && !additional ? 'Забрать афишу' : 'Подтвердить отметку'}
          </button>
        )}
        {(done ||
          (reply.already && !additional) ||
          state === 'finished' ||
          state === 'expired' ||
          state === 'used') && (
          <button className="gc-primary" onClick={passport}>
            Открыть паспорт
          </button>
        )}
        {preview && !needsMark && (
          <button className="gc-secondary" disabled={pending} onClick={() => void send('confirm')}>
            Сохранить игровую отметку отдельно
          </button>
        )}
        {['unknown', 'offline', 'conflict'].includes(state) && (
          <button
            className="gc-primary"
            disabled={pending}
            onClick={() => void send(state === 'unknown' ? 'status' : 'preview')}
          >
            <RefreshCw size={18} />
            {state === 'unknown'
              ? 'Проверить результат'
              : state === 'offline'
                ? 'Повторить'
                : 'Обновить условия'}
          </button>
        )}
        {state === 'used' && (
          <small>
            {qr
              ? 'Сканировать новый код можно на работающем планшете.'
              : 'Чтобы коснуться ещё раз, поднесите телефон к работающей метке.'}
          </small>
        )}
      </div>
      {preview && needsMark && (
        <button className="gc-secondary" disabled={pending} onClick={back}>
          Отменить
        </button>
      )}
    </section>
  );
}
