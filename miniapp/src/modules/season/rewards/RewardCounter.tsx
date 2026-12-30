import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { BadgeCheck, ScanLine, Hand, ShieldQuestion, History } from 'lucide-react';
import { useTelegram } from '../../../app/providers/TelegramProvider';
import { moment } from '../season';
import {
  abbreviate,
  confirmedResult,
  inIssueQueue,
  isGift,
  ref,
  status,
  type Inspection,
  type Office,
  type Ticket,
} from './model';
import { Receipt, Row, rewardTop } from './RewardKit';
import { remainingApproval, type ReadMoment, type Channel } from './useRewards';

type Store = Channel<Office>;
type Match = Extract<Inspection, { status: 'inspect' }>;

function Inspect({
  store,
  accept,
  waiting,
}: {
  store: Store;
  accept: (value: Match) => void;
  waiting: boolean;
}) {
  const webApp = useTelegram();
  const [value, set] = useState('');
  const release = useRef<() => void>();
  const [active, scanning] = useState(false);
  useLayoutEffect(() => () => release.current?.(), []);
  async function check(text: string) {
    set('');
    const match = await store.send<Inspection>({ action: 'inspect', proof: text }, false);
    if (!match) return;
    if (match.status === 'inspect') {
      accept(match);
      return;
    }
    store.say(
      match.status === 'limited'
        ? 'Слишком много попыток. Через минуту проверьте новый код.'
        : 'Подтверждение недоступно. Сверьте клуб и актуальный код у гостя. Подарок не передавайте.',
    );
    rewardTop();
  }
  function scan() {
    release.current?.();
    function close() {
      webApp.offEvent('qrTextReceived', receive);
      webApp.offEvent('scanQrPopupClosed', close);
      release.current = undefined;
      scanning(false);
    }
    function receive(result: { data: string }) {
      close();
      webApp.closeScanQrPopup();
      void check(result.data);
    }
    try {
      release.current = close;
      scanning(true);
      webApp.onEvent('qrTextReceived', receive);
      webApp.onEvent('scanQrPopupClosed', close);
      webApp.showScanQrPopup({ text: 'Отсканируйте код из «Моих наград»' });
    } catch {
      close();
      store.say('Сканирование недоступно. Введите цифры с экрана гостя.');
    }
  }
  return (
    <article className="sp-box sp-live">
      <h3>Проверить награду</h3>
      <p>Гость открывает «Мои награды» → «Получить». Код с планшета для этого не подходит.</p>
      {typeof webApp.showScanQrPopup === 'function' && (
        <button
          className={waiting ? 'gc-secondary' : 'gc-primary'}
          type="button"
          disabled={active}
          onClick={scan}
        >
          <ScanLine size={19} />
          Сканировать QR
        </button>
      )}
      <label>
        Без камеры · 12 цифр
        <input
          className="rw-code"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="0000 0000 0000"
          value={value.replace(/(.{4})(?=.)/g, '$1 ')}
          onChange={(e) => set(e.target.value.replace(/\D/g, '').slice(0, 12))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && value.length === 12) {
              e.preventDefault();
              void check(value);
            }
          }}
        />
      </label>
      <button
        type="button"
        className="gc-secondary"
        disabled={value.length !== 12 || active}
        onClick={() => void check(value)}
      >
        Проверить код
      </button>
      <small>Проверка ничего не списывает. Код можно переслать, поэтому сверяйте и данные гостя.</small>
    </article>
  );
}

function CaseDetails({
  ticket,
  zone,
  club,
  canHandOver,
}: {
  ticket: Ticket;
  zone: string;
  club: string;
  canHandOver?: boolean;
}) {
  const { right: r } = ticket;
  return (
    <article className="sp-box">
      <p className="sp-kicker">{club}</p>
      <h3>
        {ticket.guest} · {r.reference}
      </h3>
      <div className="rw-divider">
        <small>{ticket.reward}</small>
        <h3>{ticket.option}</h3>
        <p>{ticket.place}</p>
        {(!r.started || canHandOver) && <small>Инструкция клуба · {ticket.instruction}</small>}
      </div>
      <div className="rw-divider">
        <small>
          Право № {abbreviate(r.id)} · {moment(r.earned, zone)}
        </small>
        {r.state === 'RESERVED' && r.reserved && <b>Резерв до {moment(r.reserved, zone)}</b>}
        {r.started && (
          <small>
            Передача начата {moment(r.started, zone)} · {ticket.employee}
          </small>
        )}
        {!r.confirmed && <p>Основание исправлено. Новую передачу не начинайте.</p>}
      </div>
    </article>
  );
}

function transfer(kind: Ticket['kind']) {
  switch (kind) {
    case 'privilege':
      return {
        permission: 'Можно предоставить доступ',
        instruction: 'Предоставьте доступ один раз. Подтвердите, когда он будет у гостя.',
        result: confirmedResult(kind),
        decision: 'Подтвердить предоставление доступа',
        stop: 'Не открывайте доступ',
        hold: 'Повторный доступ запрещён. Если доступ не открыли, дождитесь решения управляющего.',
        review: 'Не предоставил или не уверен — на сверку',
        confirm: 'Уже предоставил — подтвердить',
      };
    case 'service':
      return {
        permission: 'Можно оказать услугу',
        instruction: 'Окажите услугу. Подтвердите только после выполнения.',
        result: confirmedResult(kind),
        decision: 'Подтвердить оказание услуги',
        stop: 'Не оказывайте услугу',
        hold: 'Не оказывайте услугу повторно. Если ещё не оказали, дождитесь решения управляющего.',
        review: 'Не оказал или не уверен — на сверку',
        confirm: 'Уже оказал — подтвердить',
      };
    case 'invitation':
      return {
        permission: 'Можно выдать приглашение',
        instruction: 'Передайте приглашение. Правила входа в клуб сохраняются.',
        result: confirmedResult(kind),
        decision: 'Подтвердить выдачу приглашения',
        stop: 'Не выдавайте приглашение',
        hold: 'Оставьте приглашение у себя. Повторная выдача запрещена.',
        review: 'Не выдал или не уверен — на сверку',
        confirm: 'Уже выдал — подтвердить',
      };
    default:
      return {
        permission: 'Можно передать подарок',
        instruction: 'Передайте один экземпляр. Только после передачи подтвердите вручение.',
        result: 'Подарок вручён',
        decision: 'Подтвердить вручение',
        stop: 'Не передавайте подарок',
        hold: 'Если подарок у вас, оставьте его на стойке. Повторная передача запрещена.',
        review: 'Не передал или не уверен — на сверку',
        confirm: 'Уже передал — подтвердить',
      };
  }
}

function Dispute({ ticket, store, close }: { ticket: Ticket; store: Store; close: () => void }) {
  const [note, reason] = useState('');
  const [decision, choose] = useState('');
  const given = decision === 'delivered';
  const physical = isGift(ticket.kind);
  const result = confirmedResult(ticket.kind);
  return (
    <>
      {ticket.canResolve && (
        <p className="rw-alert">
          {physical
            ? 'Единица занята. Выясните у гостя и сотрудника, состоялась ли передача. Срок и отзыв роли не освобождают подарок.'
            : 'Право на сверке. Уточните у гостя и сотрудника, что гость получил. До решения повторное использование заблокировано.'}
        </p>
      )}
      {!ticket.canResolve ? (
        <article className="sp-box">
          <h3>На сверке</h3>
          <p className="rw-alert">
            {physical
              ? 'Единица занята. Если подарок у вас, оставьте его на стойке. Не передавайте его.'
              : 'Право на сверке. ' + transfer(ticket.kind).stop + ' до решения управляющего.'}
          </p>
          <p>Решение принимает другой управляющий с правом сверки.</p>
          <button className="gc-secondary" onClick={() => void store.read()}>
            Проверить состояние
          </button>
        </article>
      ) : (
        <article className="sp-box">
          <h3>Что удалось подтвердить?</h3>
          <label>
            Основание решения
            <textarea value={note} maxLength={240} rows={3} onChange={(e) => reason(e.target.value)} />
          </label>
          <small>Не указывайте коды или контакты гостей.</small>
          {decision ? (
            <>
              <p>
                {given
                  ? physical
                    ? 'Будет записано вручение с квитанцией. Повторная выдача исключена.'
                    : 'В квитанции будет записано «' + result + '». Повторное использование исключено.'
                  : 'Передача не состоялась. Действующее право вернётся к выбору. Гарантия сохраняется до конца срока.'}
              </p>
              <button
                type="button"
                className="gc-primary"
                disabled={!note.trim()}
                onClick={async () => {
                  const done = await store.send({
                    action: decision,
                    ...ref(ticket.right),
                    note: note.trim(),
                  });
                  if (done) {
                    close();
                    store.say(
                      given
                        ? result + ' · квитанция № ' + abbreviate(done.receipt!)
                        : 'Сверка завершена. Передачи не было.',
                    );
                  }
                }}
              >
                {given ? transfer(ticket.kind).decision : 'Подтвердить отсутствие передачи'}
              </button>
              <button className="gc-secondary" type="button" onClick={() => choose('')}>
                Назад к выбору
              </button>
            </>
          ) : (
            <>
              <button className="gc-secondary" type="button" onClick={() => choose('delivered')}>
                {physical ? 'Гостю вручили' : transfer(ticket.kind).result}
              </button>
              <button className="gc-secondary" type="button" onClick={() => choose('notDelivered')}>
                Передачи не было
              </button>
            </>
          )}
        </article>
      )}
    </>
  );
}

// No positive instruction survives a lost connection, a stalled refresh,
// or the shorter server deadline. A later GET cannot grant another handoff.
function useUnconfirmedTransfer(
  opened: Ticket | undefined,
  serverTime: string,
  checked: ReadMoment | undefined,
) {
  const handoff = opened?.right.state === 'HANDOFF';
  const until = opened?.handoffUntil;
  const [expired, revoke] = useState<ReadMoment>();
  useLayoutEffect(() => {
    if (!handoff || !checked) return;
    const stop = () => revoke(checked);
    const left = () => remainingApproval(checked, serverTime, until);
    const check = () => {
      if (!left()) stop();
    };
    const timer = window.setTimeout(stop, left());
    window.addEventListener('offline', stop);
    window.addEventListener('focus', check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('offline', stop);
      window.removeEventListener('focus', check);
    };
  }, [checked, handoff, serverTime, until]);
  return handoff && (expired === checked || !remainingApproval(checked, serverTime, until));
}

export function StoppedCounter({
  leave,
  label = 'В рабочий кабинет',
}: {
  leave: () => void;
  label?: string;
}) {
  useLayoutEffect(rewardTop, []);
  return (
    <section className="sp sp-studio rw" aria-label="Выдача недоступна">
      <header className="rw-top">
        <p className="sp-kicker">Рабочий кабинет</p>
        <h2>Нет доступа к выдаче</h2>
      </header>
      <article className="sp-box" role="alert">
        <p className="rw-alert">Ничего не передавайте. Если подарок у вас, оставьте его на стойке.</p>
        <p>Сообщите управляющему, что произошло. Если гость уже получил награду, не выдавайте её повторно.</p>
        <button type="button" className="gc-primary" onClick={leave}>
          {label}
        </button>
      </article>
    </section>
  );
}

export type CounterPage = {
  current?: string;
  match?: Match;
  firstRevision?: number;
};
export function Counter({
  review,
  page,
  setPage,
  store,
  club,
}: {
  review: boolean;
  page: CounterPage;
  setPage: Dispatch<SetStateAction<CounterPage>>;
  store: Store;
  club: string;
}) {
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const state = store.data!;
  const permitted = review ? state.permissions.includes('review') : state.permissions.includes('issue');
  const opened = page.match?.case ?? state.cases.find((t) => t.right.id === page.current);
  const waiting = state.cases.filter((t) => (review ? t.right.state === 'REVIEW' : inIssueQueue(t)));
  const delivered = state.cases.filter((t) => t.right.receipt);
  const back = () => {
    store.say('');
    setPage({});
  };
  const go = (next: CounterPage) => {
    if (next.current) store.say('');
    setPage(next);
    rewardTop();
  };
  const unconfirmed = useUnconfirmedTransfer(opened, state.now, store.checked);
  // Timers may be frozen without any visibility event. A refresh that
  // finishes after the preceding approval expired cannot extend it.
  const prior = useRef<{ checked: ReadMoment; time: string; limit?: string; id?: string }>();
  const { checked } = store;
  const limit = opened?.handoffUntil;
  useLayoutEffect(() => {
    const previous = prior.current;
    prior.current =
      page.firstRevision != null && checked
        ? { checked, time: state.now, limit, id: page.current }
        : undefined;
    if (page.firstRevision == null) return;
    const gap =
      previous &&
      previous.id === page.current &&
      !remainingApproval(previous.checked, previous.time, previous.limit);
    if (unconfirmed || gap) setPage({ current: page.current });
  }, [unconfirmed, page, setPage, checked, limit, state.now]);
  if (!permitted) return <p>Эта функция больше недоступна.</p>;
  if (unconfirmed || (opened?.right.state === 'HANDOFF' && (review || !opened.right.confirmed))) {
    return (
      <div className="rw-alert" role="alert">
        <strong>Пока не передавайте награду</strong>
        <p>
          Нет свежего подтверждения. Если подарок у вас, оставьте его на стойке. Обновите данные. Не выдавайте
          награду повторно.
        </p>
        <button className="gc-secondary" type="button" onClick={() => void store.read()}>
          Проверить состояние
        </button>
      </div>
    );
  }
  if (!opened)
    return (
      <>
        {page.current && (
          <p>
            {review
              ? 'Дело уже изменено. Сверьте актуальный список.'
              : 'Активного дела нет. Награду не передавайте. Проверьте квитанции и текущий статус у гостя.'}
          </p>
        )}
        {!!waiting.length && (
          <h3>
            {review ? 'Ждут сверки' : 'Начаты ранее'} · {waiting.length}
          </h3>
        )}
        {waiting.map((t) => (
          <Row
            key={t.right.id}
            title={t.option}
            icon={ShieldQuestion}
            tone="local"
            detail={t.guest + ' · ' + t.right.reference + ' · ' + status[t.right.state]}
            onClick={() => go({ current: t.right.id })}
          />
        ))}
        {review ? (
          !waiting.length && <p className="sp-box">Открытых споров нет.</p>
        ) : (
          <>
            <Inspect store={store} accept={(match) => go({ match })} waiting={waiting.length > 0} />
            <details className="sp-box rw-conditions">
              <summary>Мои квитанции · {delivered.length}</summary>
              <div className="rw-flow">
                {delivered.map((t) => (
                  <Row
                    key={t.right.id}
                    title={t.option}
                    icon={History}
                    detail={'№ ' + abbreviate(t.right.receipt!) + ' · ' + t.guest}
                    onClick={() => go({ current: t.right.id })}
                  />
                ))}
              </div>
            </details>
          </>
        )}
      </>
    );
  const { right } = opened;
  const first =
    page.firstRevision != null && page.firstRevision === right.revision && page.current === right.id;
  const action = transfer(opened.kind);
  const handoff = right.state === 'HANDOFF' && !right.receipt;
  const recovered = handoff && !first;
  if ((handoff || page.match) && store.pending)
    return <p role="status">Пока не передавайте награду. Сверяем состояние…</p>;
  const complete = async (operation: 'finish' | 'uncertain') => {
    setPage({ current: right.id });
    if (!remainingApproval(store.checked, state.now, opened.handoffUntil)) {
      await store.read();
      return;
    }
    await store.send({ action: operation, ...ref(right) });
    rewardTop();
  };
  return (
    <>
      {page.match && (
        <article className="sp-box sp-live">
          <b>Проверка пройдена · выдача ещё не начата</b>
          <p>
            До передачи получите разрешение. Сверьте клуб, гостя, отметку участника и выбранный вариант на его
            экране.
          </p>
        </article>
      )}
      {handoff && first && (
        <div className="sp-box sp-live">
          <h3>{action.permission}</h3>
          <p>{action.instruction}</p>
        </div>
      )}
      {recovered && (
        <article className="sp-box">
          <div className="rw-alert" role="status">
            <h3>{action.stop}</h3>
            <p>Передача уже начата. Нового разрешения нет.</p>
            <p>{action.hold}</p>
          </div>
          <div>
            <strong>{opened.option}</strong>
            <p>
              {opened.guest} · {right.reference}
            </p>
          </div>
          <button type="button" className="gc-primary" onClick={() => void complete('uncertain')}>
            {action.review}
          </button>
          <button type="button" className="gc-secondary" onClick={() => void complete('finish')}>
            {action.confirm}
          </button>
          <small>При сверке награда остаётся занятой до решения управляющего.</small>
        </article>
      )}
      {right.receipt && <Receipt zone={state.zone} right={right} kind={opened.kind} />}
      {right.state === 'REVIEW' && !opened.canResolve && (
        <Dispute key={right.id} ticket={opened} store={store} close={() => go({})} />
      )}
      {recovered ? (
        <details className="sp-box rw-conditions">
          <summary>Данные передачи</summary>
          <CaseDetails ticket={opened} zone={state.zone} club={club} />
        </details>
      ) : (
        <CaseDetails ticket={opened} zone={state.zone} club={club} canHandOver={handoff && first} />
      )}
      {page.match && (
        <button
          className="gc-primary"
          type="button"
          onClick={async () => {
            const result = await store.send({
              action: 'begin',
              ...ref(right),
              proof: page.match!.check,
            });
            if (!mounted.current) return;
            const grant =
              result?.status === 'HANDOFF' && result.id === right.id
                ? { current: right.id, firstRevision: result.revision }
                : undefined;
            // Backgrounding may have discarded this inspection in the same
            // render batch. Keep the case id, never restore the old permission.
            setPage((current) => (current.match === page.match ? (grant ?? {}) : current));
            if (result && !grant)
              store.say('Повторного разрешения нет. Ничего не передавайте. Сверьте текущее состояние.');
            rewardTop();
          }}
        >
          <Hand size={18} />
          Начать передачу
        </button>
      )}
      {handoff && first && (
        <>
          <button type="button" className="gc-primary" onClick={() => void complete('finish')}>
            <BadgeCheck size={19} />
            {action.result}
          </button>
          <button type="button" className="gc-secondary" onClick={() => void complete('uncertain')}>
            Не уверен · передать на сверку
          </button>
        </>
      )}
      {right.state === 'REVIEW' && opened.canResolve && (
        <Dispute key={right.id} ticket={opened} store={store} close={() => go({})} />
      )}
      <button type="button" className="gc-back" onClick={back}>
        {page.match ? 'Отменить проверку' : 'К списку'}
      </button>
    </>
  );
}
