import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Boxes,
  ClipboardList,
  Gift,
  Hand,
  History,
  Pause,
  PenLine,
  Play,
  Plus,
  ShieldQuestion,
  UserCheck,
} from 'lucide-react';
import { guestApi } from '../../guest-cabinet/guest-api';
import {
  inIssueQueue,
  offerState,
  ref,
  type Assignment,
  type Office,
  type Offer,
  type Role,
  type Tracking,
} from './model';
import { Editor, HandlerChoice, assignmentText, launchTime, template, type Edit } from './RewardCreator';
import {
  Alert,
  Availability,
  Conditions,
  Cover,
  Row,
  Top,
  Waiting,
  rewardTop,
  useRewardBack,
  type Artwork,
} from './RewardKit';
import { Counter, StoppedCounter, type CounterPage } from './RewardCounter';
import { RewardReport } from './RewardReport';
import { ISSUE_POLL_MS, useRewards, type Channel } from './useRewards';

const permissionLabels: [Role, string][] = [
  ['issue', 'Выдача наград'],
  ['review', 'Сверка спорных передач'],
  ['stock', 'Изменение остатков'],
  ['report', 'Журнал и аналитика'],
];
type Store = Channel<Office>;
const heading = {
  home: 'Награды клуба',
  catalog: 'Награды и условия',
  roles: 'Исполнители и права',
  stock: 'Фонд наград',
  issue: 'Выдача наград',
  review: 'На сверке',
  stats: 'Результаты клуба',
  journal: 'Журнал',
  item: 'Условия награды',
};
type Page = keyof typeof heading;
const allowed = (p: Page, data: Office) => {
  const access: Partial<Record<Page, Role>> = {
    catalog: 'manage',
    roles: 'owner',
    stock: 'stock',
    item: 'manage',
    issue: 'issue',
    review: 'review',
    stats: 'report',
    journal: 'report',
  };
  const need = access[p];
  return !need || data.permissions.includes(need);
};
function Permissions({ row, store }: { row: Assignment; store: Store }) {
  const [grants, choose] = useState(row.grants);
  const manager = ['CLUB_MANAGER', 'NETWORK_MANAGER'].includes(row.role);
  const changed = permissionLabels.some(([code]) => grants.includes(code) !== row.grants.includes(code));
  return (
    <article className="sp-box">
      <strong>{assignmentText(row)}</strong>
      {permissionLabels
        .filter(([code]) => manager || code === 'issue')
        .map(([code, label]) => (
          <label className="sp-check" key={code}>
            <input
              type="checkbox"
              checked={grants.includes(code)}
              onChange={(e) =>
                choose(e.target.checked ? [...grants, code] : grants.filter((c) => c !== code))
              }
            />
            {label}
          </label>
        ))}
      {changed && (
        <>
          <small>При отзыве права выдачи начатые передачи уйдут на сверку.</small>
          <button
            type="button"
            className="gc-primary"
            onClick={async () => {
              const response = await store.send({
                action: 'access',
                id: row.id,
                revision: store.data!.staffRevision,
                grants,
              });
              if (response) store.say('Полномочия обновлены.');
            }}
          >
            Сохранить назначение
          </button>
          <button type="button" className="gc-secondary" onClick={() => choose(row.grants)}>
            Отменить изменения
          </button>
        </>
      )}
    </article>
  );
}

function Fund({ store, item, index }: { store: Store; item: Offer; index: number }) {
  const [change, ask] = useState(false);
  const [total, set] = useState('');
  const [reason, say] = useState('');
  const line = item.lines![index];
  const qty = Number(total);
  const issue = !Number.isInteger(qty) || qty < line.occupied || qty > 1000000 || total === '';
  const unit = item.terms.items[index];
  const share = (n: number) => (line.total ? (100 * n) / line.total : 0) + '%';
  return (
    <article className="sp-box">
      <p className="sp-kicker">
        {item.terms.name} · ред. {item.terms.edition}
      </p>
      <h3>{unit.name}</h3>
      {line.total === null ? (
        <p>Без лимита · вручено {line.delivered}</p>
      ) : (
        <>
          <div className="rw-grid">
            <div className="rw-cell">
              <b className="rw-total">{line.free}</b>
              <small>Свободно</small>
            </div>
            <div className="rw-cell">
              <b className="rw-total">{line.occupied}</b>
              <small>Занято из {line.total}</small>
            </div>
          </div>
          <div className="rw-quota" aria-hidden>
            <i style={{ width: share(line.delivered) }} />
            <i style={{ width: share(line.reserved) }} />
            <i
              style={{
                width: share(line.handing + line.pledged + line.review),
              }}
            />
          </div>
          <small>
            Первоначальный тираж · {line.original}. Текущий · {line.total}.
          </small>
        </>
      )}
      <p>
        В резерве {line.reserved} · передают {line.handing} · на сверке {line.review}
      </p>
      {line.total !== null && (
        <>
          <p>
            Вручено {line.delivered} · под гарантии {line.pledged}
          </p>
          {change ? (
            <div className="rw-flow">
              <label>
                Новый общий тираж
                <input
                  inputMode="numeric"
                  type="number"
                  min={line.occupied}
                  max={1000000}
                  value={total}
                  onChange={(e) => set(e.target.value)}
                />
              </label>
              <small>Не меньше {line.occupied} с учётом обязательств и вручений.</small>
              <label>
                Причина изменения
                <textarea value={reason} maxLength={240} onChange={(e) => say(e.target.value)} />
              </label>
              <small>Без контактов, кодов и личных данных.</small>
              <button
                type="button"
                className="gc-primary"
                disabled={issue || qty === line.total || !reason.trim()}
                onClick={async () => {
                  const result = await store.send({
                    action: 'adjust',
                    ...ref(item),
                    option: index,
                    total: qty,
                    note: reason.trim(),
                  });
                  if (result) {
                    ask(false);
                    store.say('Тираж изменён. Операция записана в журнал.');
                  }
                }}
              >
                Подтвердить новый тираж
              </button>
              <button type="button" className="gc-secondary" onClick={() => ask(false)}>
                Отмена
              </button>
            </div>
          ) : (
            <button type="button" className="gc-secondary" onClick={() => ask(true)}>
              Изменить тираж
            </button>
          )}
        </>
      )}
    </article>
  );
}
function Delegation({ item, store }: { item: Offer; store: Store }) {
  const [handlers, pick] = useState(item.terms.handlers);
  const active = store.data!.staff?.filter((a) => a.grants.includes('issue')).map((a) => a.id) ?? [];
  const stale = handlers.some((id) => !active.includes(id));
  const changed =
    handlers.length !== item.terms.handlers.length ||
    handlers.some((id) => !item.terms.handlers.includes(id));
  return (
    <details className="sp-box rw-conditions" open={stale}>
      <summary>
        Исполнители ·{' '}
        {active.length === 0
          ? 'нет доступа'
          : stale
            ? 'проверьте назначения'
            : handlers.length || 'все с правом выдачи'}
      </summary>
      <HandlerChoice state={store.data!} chosen={handlers} update={pick} />
      {changed && (
        <>
          <p>Передачи исключённых исполнителей уйдут на сверку. Условия для гостей и тираж сохранятся.</p>
          <button
            className="gc-primary"
            type="button"
            disabled={!active.length || stale}
            onClick={async () => {
              const saved = await store.send({
                action: 'handlers',
                ...ref(item),
                grants: handlers,
              });
              if (saved) store.say('Исполнители обновлены.');
            }}
          >
            Сохранить исполнителей
          </button>
        </>
      )}
    </details>
  );
}
function Detail({
  item,
  store,
  edit,
  access,
}: {
  item: Offer;
  store: Store;
  edit: (value: Edit) => void;
  access: Artwork;
}) {
  const [end, ask] = useState(false);
  const state = store.data!;
  const toggle = item.state === 'PAUSED' ? 'resume' : 'pause';
  async function change(action: string) {
    const result = await store.send({ action, ...ref(item) });
    if (result) {
      ask(false);
      rewardTop();
    }
  }
  return (
    <>
      <Cover offer={item} access={access} tag={offerState(item, state.now)}>
        <small>{launchTime(item, state.zone)}</small>
      </Cover>
      {item.terms.items.map((it, i) => (
        <div key={i} className="sp-box">
          <b>{it.name}</b>
          <Availability offer={item} index={i} />
        </div>
      ))}
      {item.terms.guarantee !== null && (
        <p>
          Обеспечено прав · {item.terms.guarantee}. Осталось новых · {item.left}.
        </p>
      )}
      <Conditions offer={item} />
      <Delegation item={item} store={store} key={item.revision} />
      <Row
        title="Оформление"
        detail="Название, обложка и описание"
        onClick={() => edit(template(state, item))}
        icon={PenLine}
      />
      <Row
        title="Новая редакция"
        detail="Будущая ночь и отдельный тираж"
        onClick={() => edit(template(state, item, true))}
        icon={History}
      />
      {item.state !== 'ENDED' && (
        <article className="sp-box">
          <small>
            Для подарка все визиты ступени должны прийтись на время действия награды. Во время паузы цифровое
            задание может завершиться без подарка. Сроки прежних прав сохранятся.
          </small>
          <button type="button" className="gc-secondary" onClick={() => void change(toggle)}>
            {toggle === 'pause' ? (
              <>
                <Pause size={17} />
                Приостановить
              </>
            ) : (
              <>
                <Play size={17} />
                Возобновить
              </>
            )}
          </button>
          {end ? (
            <>
              <p>
                После завершения новые ночи не засчитываются. Ранее заработанные права и визиты, полученные с
                задержкой, сохраняются.
              </p>
              <button type="button" className="gc-primary" onClick={() => void change('end')}>
                Да, завершить начисление
              </button>
              <button type="button" className="gc-secondary" onClick={() => ask(false)}>
                Отмена
              </button>
            </>
          ) : (
            <button type="button" className="gc-back" onClick={() => ask(true)}>
              Завершить начисление
            </button>
          )}
        </article>
      )}
    </>
  );
}

export function RewardOffice({
  credential,
  clubId,
  club,
  close,
  tracking,
  desk = false,
}: {
  credential: string;
  clubId: string;
  club?: string;
  close: () => void;
  tracking?: Tracking;
  desk?: boolean;
}) {
  const request = useMemo(() => guestApi(credential), [credential]);
  const url = '/api/guest-program/staff/clubs/' + clubId + '/passport/rewards';
  const [selectedPage, choose] = useState<Page>('home');
  const [counter, inspect] = useState<CounterPage>({});
  // A case id is only a navigation hint. Approval and inspection are never restored.
  const disarm = useCallback(() => {
    inspect((previous) => ({ current: previous.current ?? previous.match?.case.right.id }));
  }, []);
  const watching = selectedPage !== 'review' && (counter.current || counter.match);
  const store = useRewards<Office>(request, url, watching ? disarm : undefined);
  const { data, pending, read } = store;
  const reportDesk = tracking?.reportDesk;
  const [stoppedInEditor, stopInEditor] = useState(false);
  useLayoutEffect(
    () => () => {
      if (!desk) reportDesk?.('menu');
    },
    [desk, reportDesk],
  );
  // Leave only a non-identifying safety message if either the club
  // profile or the reward desk revokes access during a transfer.
  useLayoutEffect(() => {
    if (watching && (store.accessDenied || (data && !data.permissions.includes('issue')))) {
      // Staff can enter from the desk or from the season editor.
      if (reportDesk && (desk || store.accessDenied)) reportDesk('stopped');
      else stopInEditor(true);
      return;
    }
    if (!reportDesk) return;
    if (!watching) reportDesk('menu');
    else if (data) {
      const open =
        counter.match ||
        data.cases.some((ticket) => ticket.right.id === counter.current && inIssueQueue(ticket));
      reportDesk(open ? 'issuing' : 'menu');
    }
  }, [reportDesk, watching, data, store.accessDenied, counter, desk]);
  const direct = desk && data?.permissions.length === 1 && data.permissions[0] === 'issue';
  const page = direct ? 'issue' : selectedPage;
  const [active, select] = useState('');
  const [edit, draft] = useState<Edit>();
  const dirty = !!edit?.dirty;
  const reportPending = tracking?.reportPending;
  const reportDirty = tracking?.reportDirty;
  useLayoutEffect(() => {
    reportPending?.(pending);
    return () => reportPending?.(false);
  }, [reportPending, pending]);
  useLayoutEffect(() => {
    reportDirty?.(dirty);
    return () => reportDirty?.(false);
  }, [reportDirty, dirty]);
  useLayoutEffect(() => {
    stopInEditor(false);
    draft(undefined);
    inspect({});
    select('');
    choose('home');
  }, [request, url]);
  useLayoutEffect(() => {
    if (!data || !allowed(page, data)) {
      if (data) inspect({});
      else disarm();
      // Keep the in-memory editor across temporary backgrounding, hidden
      // until this same account has freshly confirmed access.
      if (data || !document.hidden) draft(undefined);
      if (data) choose('home');
    }
  }, [page, data, disarm]);
  useEffect(() => {
    if (!data || edit || stoppedInEditor) return;
    const id = window.setInterval(
      () => void read(true),
      page === 'issue' || page === 'review' ? ISSUE_POLL_MS : 30000,
    );
    return () => window.clearInterval(id);
  }, [read, data, edit, page, stoppedInEditor]);
  function go(next: Page, id = '') {
    store.say('');
    choose(next);
    select(id);
    draft(undefined);
    inspect({});
    rewardTop();
  }
  function compose(value: Edit) {
    draft(value);
    store.say('');
    rewardTop();
  }
  function back() {
    if (pending) return;
    if (edit) {
      if (edit.preview) {
        compose({ ...edit, preview: false });
        return;
      }
      if (!dirty || !tracking || tracking.canLeave()) {
        draft(undefined);
        rewardTop();
      }
      return;
    }
    if (data && (counter.current || counter.match)) {
      store.say('');
      inspect({});
      rewardTop();
      return;
    }
    if (direct || page === 'home' || !data) {
      close();
      return;
    }
    go(page === 'item' ? 'catalog' : 'home');
  }
  useRewardBack(tracking?.inner, stoppedInEditor ? close : back);
  if (stoppedInEditor) return <StoppedCounter leave={close} label="К паспорту" />;
  async function save(publish: boolean) {
    if (!edit || pending) return;
    const action = edit.mode === 'design' ? 'design' : publish ? 'publish' : 'draft';
    const response = await store.send({
      action,
      ...(edit.initial ? ref(edit.initial) : {}),
      terms: edit.terms,
      previous: edit.previous,
    });
    if (response) {
      if (publish) go('item', response.id);
      else go('catalog');
      store.say(
        action === 'publish'
          ? 'Условия опубликованы. Начисление начнётся с выбранной ночи.'
          : action === 'design'
            ? 'Оформление обновлено.'
            : 'Черновик сохранён.',
      );
    }
  }
  const item = data?.offers?.find((o) => o.id === active);
  const list = data?.offers?.filter((o) => o.state !== 'DRAFT') ?? [];
  const access = { credential, clubId };
  const label = edit?.preview
    ? 'К настройке'
    : edit
      ? 'Назад'
      : data && (counter.current || counter.match)
        ? 'К списку'
        : direct || page === 'home'
          ? desk
            ? 'В кабинет'
            : 'К паспорту'
          : page === 'item'
            ? 'Все награды'
            : 'Награды клуба';
  const title = edit?.preview
    ? 'Предпросмотр'
    : edit
      ? edit.mode === 'design'
        ? 'Оформление'
        : 'Настройка награды'
      : heading[!data && watching ? 'issue' : page];
  return (
    <section className="sp sp-studio rw" aria-label="Награды клуба">
      <Top
        title={title}
        label={label}
        club={club}
        back={back}
        busy={pending}
        reload={
          !edit && data && page !== 'journal' && page !== 'stats'
            ? () => {
                if (counter.current) disarm();
                else inspect({});
                void read();
              }
            : undefined
        }
      />
      {!data ? (
        <Waiting store={store} />
      ) : (
        <>
          <Alert note={store.message} />
          <fieldset disabled={pending}>
            {edit && data.permissions.includes('manage') ? (
              <Editor
                state={data}
                edit={edit}
                update={draft}
                preview={() => compose({ ...edit, preview: !edit.preview })}
                save={save}
                access={access}
              />
            ) : (
              <>
                {page === 'home' && (
                  <>
                    {allowed('issue', data) && (
                      <Row
                        title="Выдача наград"
                        detail="Проверить QR или ввести цифры"
                        icon={Hand}
                        onClick={() => go('issue')}
                      />
                    )}
                    {allowed('review', data) && (
                      <Row
                        title="На сверке"
                        detail={'Открыто · ' + data.cases.filter((t) => t.right.state === 'REVIEW').length}
                        icon={ShieldQuestion}
                        tone="local"
                        onClick={() => go('review')}
                      />
                    )}
                    {allowed('catalog', data) && (
                      <Row
                        title="Награды и условия"
                        detail={
                          'Опубликовано · ' +
                          list.length +
                          ' · черновики ' +
                          (data.offers.length - list.length)
                        }
                        icon={Gift}
                        onClick={() => go('catalog')}
                      />
                    )}
                    {allowed('roles', data) && (
                      <Row
                        title="Исполнители и права"
                        detail="Выдача, сверка, фонд и отчёты"
                        icon={UserCheck}
                        tone="poster"
                        onClick={() => go('roles')}
                      />
                    )}
                    {allowed('stock', data) && (
                      <Row
                        title="Фонд наград"
                        detail="Тираж и свободный остаток"
                        icon={Boxes}
                        tone="star"
                        onClick={() => go('stock')}
                      />
                    )}
                    {allowed('stats', data) && (
                      <>
                        <Row
                          title="Результаты клуба"
                          detail="Задания, награды и возвраты гостей"
                          icon={BarChart3}
                          tone="poster"
                          onClick={() => go('stats')}
                        />
                        <Row
                          title="Журнал"
                          detail="Права, операции и квитанции"
                          icon={ClipboardList}
                          onClick={() => go('journal')}
                        />
                      </>
                    )}
                  </>
                )}
                {page === 'roles' && (
                  <>
                    <p>
                      Назначения действуют только в этом клубе. Выдача не даёт права исправлять входы или
                      решать споры.
                    </p>
                    {!data.staff?.length && <p>Сначала назначьте сотрудника в команде клуба.</p>}
                    {data.staff?.map((a) => (
                      <Permissions key={a.id + ':' + data.staffRevision} row={a} store={store} />
                    ))}
                  </>
                )}
                {page === 'catalog' && (
                  <>
                    <button type="button" className="gc-primary" onClick={() => compose(template(data))}>
                      <Plus size={17} />
                      Создать награду
                    </button>
                    {!data.offers.length && (
                      <article className="sp-box">
                        <h3>Начните с задания</h3>
                        <p>
                          Выберите будущую рабочую ночь в паспорте и назначьте сотрудника на выдачу.
                          Подключение добровольное.
                        </p>
                      </article>
                    )}
                    {data.offers.map((o) => (
                      <Row
                        key={o.id}
                        title={o.terms.name}
                        detail={
                          offerState(o, data.now) +
                          ' · ' +
                          (o.goal?.name ?? 'Без задания') +
                          ' · ред. ' +
                          o.terms.edition
                        }
                        onClick={() => (o.state === 'DRAFT' ? compose(template(data, o)) : go('item', o.id))}
                      />
                    ))}
                  </>
                )}
                {page === 'item' && item && (
                  <Detail item={item} store={store} edit={compose} access={access} />
                )}
                {page === 'stock' && (
                  <>
                    <small>
                      В фонде каждая единица учтена один раз. При вручении из резерва свободный остаток не
                      меняется.
                    </small>
                    {!list.length && <p>В фонде нет опубликованных наград.</p>}
                    {list.map((o) =>
                      o.terms.items.map((_, i) => (
                        <Fund store={store} key={o.id + ':' + o.revision + ':' + i} item={o} index={i} />
                      )),
                    )}
                  </>
                )}
                {(page === 'review' || page === 'issue') && (
                  <Counter
                    page={counter}
                    setPage={inspect}
                    review={page === 'review'}
                    store={store}
                    club={club ?? 'Клуб'}
                  />
                )}
                {(page === 'stats' || page === 'journal') && allowed(page, data) && (
                  <RewardReport
                    api={request}
                    url={url}
                    data={data}
                    initial={page}
                    onDenied={() => void read()}
                  />
                )}
              </>
            )}
          </fieldset>
        </>
      )}
    </section>
  );
}
