import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { AlarmClock, Bell, CheckCircle2, Gift, History, QrCode, Ticket } from 'lucide-react';
import { moment } from '../season';
import {
  confirmedResult,
  isGift,
  guarantee,
  hours,
  ref,
  selectable,
  status,
  upcoming,
  offerState,
  type Api,
  type Offer,
  type Presentation,
  type Right,
  type Wallet,
} from './model';
import {
  Alert,
  Availability,
  Conditions,
  Cover,
  Receipt,
  Row,
  Top,
  Waiting,
  rewardTop,
  useRewardBack,
  type Artwork,
} from './RewardKit';
import { useRewards, type Channel } from './useRewards';

function Reminders({ store }: { store: Channel<Wallet> }) {
  const current = store.data?.preferences;
  const [earned, first] = useState(current?.earned ?? false);
  const [ending, last] = useState(current?.ending ?? false);
  if (!current) return null;
  const changed = earned !== current.earned || ending !== current.ending;
  return (
    <section className="sp-box">
      <h3>Уведомления о наградах</h3>
      <small>
        Только в «Моих наградах». Учитываем тихие часы клуба из настроек новостей. Сообщений в Telegram нет.
      </small>
      <label className="sp-check">
        <input type="checkbox" checked={earned} onChange={(e) => first(e.target.checked)} />
        Право получено
      </label>
      <label className="sp-check">
        <input type="checkbox" checked={ending} onChange={(e) => last(e.target.checked)} />
        Осталось не больше суток
      </label>
      <button
        className="gc-secondary"
        type="button"
        disabled={store.pending || !changed}
        onClick={async () => {
          const result = await store.send({
            action: 'preferences',
            revision: current.revision,
            earned,
            ending,
          });
          if (result) store.say('Настройки наград сохранены для обоих входов.');
        }}
      >
        Сохранить уведомления
      </button>
    </section>
  );
}
export function RewardPreferences({ request, club }: { request: Api; club: string }) {
  const store = useRewards<Wallet>(request, '/api/guest-cabinet/clubs/' + club + '/passport/rewards');
  return (
    <div className="sp sp-studio rw">
      {store.data ? (
        <>
          <Alert note={store.message} />
          <Reminders key={store.data.preferences.revision} store={store} />
        </>
      ) : (
        <Waiting store={store} />
      )}
    </div>
  );
}

function Token({
  value,
  zone,
  item,
  participant,
  close,
}: {
  value: Presentation;
  zone: string;
  item: string;
  participant: string;
  close: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() =>
      panel.current?.scrollIntoView({ block: 'center', inline: 'nearest' }),
    );
    return () => cancelAnimationFrame(frame);
  }, []);
  const end = useRef(performance.now() + Date.parse(value.until) - Date.parse(value.now));
  const [seconds, tick] = useState(() => Math.ceil((end.current - performance.now()) / 1000));
  useEffect(() => {
    const id = window.setInterval(() => tick(Math.ceil((end.current - performance.now()) / 1000)), 500);
    return () => window.clearInterval(id);
  }, []);
  return (
    <article className="sp-box rw-qr">
      {seconds > 0 ? (
        <>
          <div className="rw-token-home" ref={panel}>
            <b>{item}</b>
            <small>Отметка участника · {participant}</small>
            <QRCodeSVG
              value={value.visual}
              size={186}
              level="M"
              aria-label="Временный код получения"
              role="img"
            />
            <small>Без камеры назовите цифры</small>
            <strong className="rw-digits">{value.manual.match(/.{1,4}/g)?.join(' ')}</strong>
            <small>
              Осталось {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} · до{' '}
              {moment(value.until, zone)}
            </small>
          </div>
          <p className="rw-small">
            Не пересылайте код. Другой человек может предъявить его раньше вас. Новый код заменяет предыдущий
            в обоих ботах.
          </p>
        </>
      ) : (
        <p role="status">Срок кода вышел. Проверьте резерв и откройте новый код.</p>
      )}
      <button type="button" className="gc-secondary" onClick={close}>
        Проверить результат
      </button>
    </article>
  );
}

function Options({ right, offer, store }: { right: Right; offer: Offer; store: Channel<Wallet> }) {
  const { terms: t, lines } = offer;
  const mainGone = t.guarantee === null && lines?.[0].free === 0;
  const chosen = right.state === 'CHOSEN' ? right.item : undefined;
  const chosenMissing = chosen !== undefined && t.guarantee === null && lines?.[chosen].free === 0;
  const showAlternative = mainGone && (chosen === undefined || chosenMissing);
  const gift = isGift(t.items[0]?.kind);
  const where = (
    <p className="rw-small">
      <strong>{t.place}</strong> · {hours(t)}
    </p>
  );
  const change = async (action: string, option?: number) => {
    const result = await store.send({ action, ...ref(right), option });
    if (result) rewardTop();
  };
  return (
    <>
      {(chosen === undefined || chosenMissing) && where}
      {showAlternative && (
        <article className="sp-box sp-live">
          <h3>Доступна замена</h3>
          <p>Вариант «{t.items[0].name}» недоступен. Замену выбираете только вы.</p>
          <Availability offer={offer} index={0} />
        </article>
      )}
      {chosen !== undefined && !chosenMissing && (
        <article className="sp-box sp-live">
          <h3>Ваш выбор · {t.items[chosen].name}</h3>
          <p>
            {t.guarantee
              ? gift
                ? 'Подарок закреплён за вами до окончания права.'
                : 'Место закреплено за вами до окончания права.'
              : 'Выбор сохранён. Наличие сверим при резервировании.'}
          </p>
          <button className="gc-primary" type="button" onClick={() => void change('reserve')}>
            Зарезервировать на {t.reserveMinutes} мин.
          </button>
          {where}
          <small>Если срок права наступит раньше, резерв закончится вместе с ним.</small>
        </article>
      )}
      {chosenMissing && (
        <p className="rw-alert">
          Варианта «{t.items[chosen].name}» сейчас нет. Вы можете дождаться освобождения или выбрать другой.
        </p>
      )}
      <div className="rw-flow">
        <b>
          {chosen !== undefined
            ? 'Варианты'
            : t.items.length > 1
              ? 'Выберите один вариант'
              : gift
                ? 'Ваш подарок'
                : 'Ваша награда'}
        </b>
        {t.items.map((item, index) => {
          // The unavailable main item and its stock already appear above the alternatives.
          if (showAlternative && index === 0) return null;
          const blocked = t.guarantee === null && lines?.[index].free === 0;
          const active = chosen === index;
          return (
            <div className={'rw-option' + (active ? ' rw-selected' : '')} key={index}>
              <div className="sp-row">
                <strong>{item.name}</strong>
                {active && <CheckCircle2 size={18} />}
              </div>
              <Availability offer={offer} index={index} held={t.guarantee !== null} />
              {!blocked && !active && (
                <button
                  className={
                    chosen === undefined && (index === 0 || (mainGone && index === 1))
                      ? 'gc-primary'
                      : 'gc-secondary'
                  }
                  type="button"
                  onClick={() => void change('choose', index)}
                >
                  {mainGone ? 'Принять замену · ' : chosen !== undefined ? 'Сменить на ' : 'Выбрать · '}
                  {item.name}
                </button>
              )}
            </div>
          );
        })}
        {right.state !== 'DEFERRED' && (
          <button type="button" className="gc-secondary" onClick={() => void change('later')}>
            Решить позже
          </button>
        )}
        {right.state === 'DEFERRED' && <small>Вы отложили выбор. Вернитесь до окончания права.</small>}
      </div>
    </>
  );
}

function RightPage({
  right,
  offer,
  access,
  store,
  code,
  setCode,
  stop,
}: {
  right: Right;
  offer: Offer;
  access: Artwork;
  store: Channel<Wallet>;
  code?: Presentation;
  setCode: (value?: Presentation) => void;
  stop: () => void;
}) {
  const zone = store.data!.zone;
  const [cancel, ask] = useState(false);
  const { terms: t } = offer;
  const state = right.state;
  const reserved = state === 'RESERVED';
  const shown = reserved && code?.id === right.id;
  const item = right.item === undefined ? undefined : t.items[right.item];
  const receipt = state === 'DELIVERED';
  if (shown)
    return (
      <Token
        value={code}
        zone={zone}
        item={item?.name ?? t.name}
        participant={right.reference}
        close={stop}
      />
    );
  return (
    <>
      <Cover
        offer={offer}
        access={access}
        tag={receipt && !isGift(item?.kind) ? confirmedResult(item?.kind) : status[state]}
        compact
      >
        {item && state !== 'CHOSEN' && <b>{item.name}</b>}
        <div className="rw-dates">
          <small>
            {offer.goal?.name} · ступень {t.step} · цикл {right.cycle}
          </small>
          <small>Право получено {moment(right.earned, zone)}</small>
          {reserved && right.reserved && <strong>Резерв до {moment(right.reserved, zone)}</strong>}
          {(selectable(right) || reserved) && (
            <small>
              {right.soon ? 'Скоро истечёт · ' : ''}Использовать до {moment(right.expires, zone)}
            </small>
          )}
        </div>
      </Cover>
      {receipt && <Receipt right={right} zone={zone} kind={item?.kind} />}
      {!right.confirmed && receipt && (
        <p>Вход исправлен после выдачи. Квитанция сохранена. Ничего возвращать не нужно.</p>
      )}
      {state === 'REVIEW' && (
        <article className="sp-box">
          <h3>Клуб проверяет результат</h3>
          <p>Повторная выдача заблокирована до решения управляющего. Заново предъявлять код не нужно.</p>
          <button type="button" className="gc-secondary" onClick={() => void store.read()}>
            Проверить результат
          </button>
        </article>
      )}
      {state === 'HANDOFF' && (
        <article className="sp-box">
          <h3>Сотрудник начал передачу</h3>
          <p>Не показывайте код повторно. После подтверждения здесь появится квитанция.</p>
          <button type="button" className="gc-secondary" onClick={() => void store.read()}>
            Проверить результат
          </button>
          <button
            type="button"
            className="gc-back"
            onClick={() => void store.send({ action: 'dispute', ...ref(right) })}
          >
            Возник вопрос · передать на сверку
          </button>
        </article>
      )}
      {state === 'EXPIRED' && (
        <p className="sp-box">Срок закончился {moment(right.expires, zone)}. Выдача не проводилась.</p>
      )}
      {state === 'VOID' && (
        <p className="sp-box">
          После исправления не хватает подтверждённых входов. Если основание восстановится, прежний срок не
          продлится.
        </p>
      )}
      {(reserved || selectable(right)) && !right.inHours && (
        <div className="sp-box" role="status">
          {right.opens ? (
            <>
              <strong>Выдача откроется {moment(right.opens, zone)}</strong>
              {right.reserved && Date.parse(right.reserved) <= Date.parse(right.opens) && (
                <p>Резерв закончится раньше. Вы сможете выбрать снова из доступных вариантов.</p>
              )}
            </>
          ) : (
            <p>До конца срока новых часов выдачи нет. Уточните условия в клубе.</p>
          )}
        </div>
      )}
      {reserved && (
        <article className="sp-box">
          <div>
            <strong>{t.place}</strong>
            <small>{hours(t)}</small>
          </div>
          <p>{t.instructions}</p>
          <small>
            Сверьте с сотрудником отметку участника · {right.reference}. Сама отметка не даёт права на
            получение.
          </small>
          {!cancel && (
            <>
              {right.inHours && (
                <button
                  className="gc-primary"
                  type="button"
                  onClick={async () => {
                    const response = await store.send<Presentation>(
                      { action: 'present', ...ref(right) },
                      false,
                    );
                    if (response) {
                      setCode({ ...response, revision: right.revision });
                    }
                  }}
                >
                  <QrCode size={19} />
                  Получить
                </button>
              )}
              <button type="button" className="gc-secondary" onClick={() => ask(true)}>
                Отменить резерв
              </button>
            </>
          )}
          {cancel && (
            <>
              <p>
                {t.guarantee
                  ? 'Гарантия останется с вами до конца срока.'
                  : 'Этот вариант снова станет доступен другим гостям.'}{' '}
                Ваш выбор и право сохранятся до указанного срока.
              </p>
              <button type="button" className="gc-primary" onClick={() => ask(false)}>
                Оставить резерв
              </button>
              <button
                type="button"
                className="gc-secondary"
                onClick={async () => {
                  await store.send({ action: 'cancel', ...ref(right) });
                  ask(false);
                  rewardTop();
                }}
              >
                Да, отменить резерв
              </button>
            </>
          )}
        </article>
      )}
      {selectable(right) && <Options right={right} offer={offer} store={store} />}
      <Conditions offer={offer} />
    </>
  );
}

type Page = { right: string } | { offer: string } | 'notices' | 'history' | 'home';

export function RewardGuest({
  request,
  url,
  club,
  credential,
  back,
  inner,
}: {
  request: Api;
  url: string;
  club: string;
  credential: string;
  back: () => void;
  inner: MutableRefObject<(() => void) | undefined>;
}) {
  const store = useRewards<Wallet>(request, url);
  const { data, read, pending } = store;
  const [page, setPage] = useState<Page>('home');
  const [code, setCode] = useState<Presentation>();
  const current =
    typeof page === 'object' && 'right' in page ? data?.rights.find((r) => r.id === page.right) : undefined;
  const id = current?.offer ?? (typeof page === 'object' && 'offer' in page ? page.offer : undefined);
  const offer = data?.offers.find((o) => o.id === id);
  const show = (p: Page) => {
    setPage(p);
    store.say('');
    setCode(undefined);
    rewardTop();
  };
  const stop = () => {
    setCode(undefined);
    void read();
  };
  const close = () => {
    if (pending) return;
    if (code) {
      stop();
      return;
    }
    if (page === 'home' || !data) {
      back();
      return;
    }
    show(current && !upcoming(current) ? 'history' : 'home');
  };
  useRewardBack(inner, close);
  useLayoutEffect(() => {
    if (
      current?.state !== 'RESERVED' ||
      (code && (code.id !== current.id || code.revision !== current.revision))
    )
      setCode(undefined);
  }, [current, code]);
  useEffect(() => {
    if (!data || (current && !upcoming(current))) return;
    const timer = window.setInterval(
      () => void read(true),
      code || current?.state === 'HANDOFF' || current?.state === 'REVIEW' ? 4000 : 30000,
    );
    return () => window.clearInterval(timer);
  }, [read, code, current, data]);
  const name =
    page === 'notices'
      ? 'Уведомления'
      : page === 'history'
        ? 'История'
        : current
          ? 'Получение'
          : offer
            ? 'Условия клуба'
            : 'Мои награды';
  const access = { clubId: data?.club ?? '', credential };
  const active = data?.rights.filter(upcoming) ?? [];
  const history = data?.rights.filter((r) => !upcoming(r)).reverse() ?? [];
  const possible =
    data?.offers.filter(
      (o) =>
        o.state !== 'ENDED' &&
        !o.closed &&
        !active.some((r) => r.offer === o.id) &&
        data.rights.filter((r) => r.offer === o.id).length < o.terms.perGuest,
    ) ?? [];
  const card = (r: Right) => {
    const o = data!.offers.find((o) => o.id === r.offer)!;
    const item = r.item === undefined ? undefined : o.terms.items[r.item];
    const exhausted = r.state === 'OPEN' && o.terms.guarantee === null && o.lines?.[0].free === 0;
    const label = exhausted
      ? 'Доступна замена'
      : r.state === 'DELIVERED' && !isGift(item?.kind)
        ? confirmedResult(item?.kind)
        : status[r.state];
    const due = r.reserved || r.expires;
    const historyDate = r.delivered || r.expires;
    return (
      <Row
        key={r.id}
        title={o.terms.name}
        icon={r.receipt ? CheckCircle2 : r.soon ? AlarmClock : Gift}
        tone={r.receipt ? 'poster' : r.soon ? 'local' : 'dawn'}
        onClick={() => show({ right: r.id })}
        detail={
          <>
            {label}
            {item ? ' · ' + item.name : ''}
            <br />
            {upcoming(r)
              ? r.state === 'HANDOFF' || r.state === 'REVIEW'
                ? 'Передачу нельзя повторить'
                : (r.soon ? 'Скоро истечёт · ' : '') + 'До ' + moment(due, data!.zone)
              : moment(historyDate, data!.zone)}
          </>
        }
      />
    );
  };
  return (
    <section className="sp rw sp-studio" aria-label="Мои награды">
      <Top
        title={code ? 'Покажите сотруднику' : name}
        club={club}
        label={page === 'home' || !data ? 'К паспорту' : code ? 'К резерву' : 'Мои награды'}
        back={close}
        busy={pending}
        reload={data ? () => void read() : undefined}
      />
      {!data ? (
        <Waiting store={store} />
      ) : (
        <>
          <Alert note={store.message} />
          <fieldset disabled={pending}>
            {current && offer ? (
              <RightPage
                key={current.id + ':' + current.revision}
                right={current}
                offer={offer}
                store={store}
                access={access}
                code={code}
                setCode={setCode}
                stop={stop}
              />
            ) : offer ? (
              <>
                {offer.closed ? (
                  <article className="sp-box sp-live">
                    <h3>Период накопления завершён</h3>
                    <p>
                      Новые визиты на эту награду не влияют. Если запись пришла позже, учитывается фактическое
                      время входа. Проверьте «Мои награды».
                    </p>
                  </article>
                ) : (
                  offer.left === 0 && (
                    <article className="sp-box sp-live">
                      <h3>
                        {isGift(offer.terms.items[0]?.kind)
                          ? 'Все подарки уже распределены'
                          : 'Все места уже распределены'}
                      </h3>
                      <p>
                        {isGift(offer.terms.items[0]?.kind)
                          ? 'Новых подарков по этой гарантии нет.'
                          : 'Свободных мест по этой гарантии нет.'}{' '}
                        Личные достижения сохраняются.
                      </p>
                    </article>
                  )
                )}
                <Cover
                  offer={offer}
                  compact={offer.closed || offer.left === 0}
                  tag={offerState(offer, data.now)}
                  access={access}
                />
                {!offer.closed && offer.left !== 0 && <p>{guarantee(offer.terms)}</p>}
                {!offer.closed && offer.state === 'PAUSED' && (
                  <p className="sp-hint">
                    Накопление на паузе. Личные визиты в эти дни не дают права на награду.
                  </p>
                )}
                {!offer.closed && offer.left != null && offer.left > 0 && (
                  <p className="sp-hint">
                    {isGift(offer.terms.items[0]?.kind) ? 'Подарков' : 'Мест'} по гарантии осталось ·{' '}
                    {offer.left}
                  </p>
                )}
                {offer.terms.items.map((it, i) => (
                  <article className="sp-box" key={i}>
                    <strong>{it.name}</strong>
                    <Availability offer={offer} index={i} />
                  </article>
                ))}
                <Conditions offer={offer} expanded />
              </>
            ) : page === 'history' ? (
              <>
                {history.map(card)}
                {!history.length && <p>Пока нет завершённых выдач.</p>}
              </>
            ) : page === 'notices' ? (
              <Reminders store={store} key={data.preferences.revision} />
            ) : (
              <>
                {data.paused && (
                  <p className="sp-hint">
                    Накопление на паузе. Уже полученные права действуют до своего срока.
                  </p>
                )}
                {data.inbox.map((message) => {
                  const right = active.find((r) => r.id === message.id);
                  if (!right) return null;
                  return (
                    <button
                      className="gc-secondary"
                      key={message.id + message.kind}
                      onClick={() => show({ right: right.id })}
                    >
                      <Bell size={17} />
                      {message.kind === 'ending' ? 'Осталось меньше суток' : 'Новая награда'} ·{' '}
                      {data.offers.find((o) => o.id === right.offer)?.terms.name}
                    </button>
                  );
                })}
                {active.length ? (
                  <>
                    <div className="rw-row">
                      <strong>Актуальные · {active.length}</strong>
                      <small>По часам клуба</small>
                    </div>
                    {active.map(card)}
                  </>
                ) : (
                  <div className="sp-box">
                    <b>Пока нет наград к получению</b>
                    <p>
                      {possible.length ? 'Изучите условия доступных заданий. ' : ''}Коллекция афиш и знаки
                      остаются в паспорте.
                    </p>
                  </div>
                )}
                {!!possible.length && (
                  <>
                    <h3>Условия до участия</h3>
                    {possible.map((o) => (
                      <Row
                        key={o.id}
                        title={o.terms.name}
                        icon={Ticket}
                        tone="poster"
                        detail={
                          <>
                            {o.goal?.name} · {o.terms.step}
                            <br />
                            {offerState(o, data.now)} ·{' '}
                            {o.left === 0
                              ? isGift(o.terms.items[0]?.kind)
                                ? 'Все подарки распределены'
                                : 'Все места распределены'
                              : o.terms.guarantee !== null
                                ? 'По гарантии'
                                : o.terms.items.some((i) => i.quantity !== null)
                                  ? 'Есть замена'
                                  : 'Без лимита'}
                          </>
                        }
                        onClick={() => show({ offer: o.id })}
                      />
                    ))}
                  </>
                )}
                <Row
                  title="История"
                  icon={History}
                  tone="local"
                  onClick={() => show('history')}
                  detail={'Завершено · ' + history.length}
                />
                <Row
                  title="Уведомления"
                  icon={Bell}
                  onClick={() => show('notices')}
                  detail={
                    data.preferences.earned || data.preferences.ending ? 'Включены в кабинете' : 'Выключены'
                  }
                />
              </>
            )}
          </fieldset>
        </>
      )}
    </section>
  );
}
