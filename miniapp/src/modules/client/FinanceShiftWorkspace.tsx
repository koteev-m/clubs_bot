import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { ArrowLeft, ClipboardCheck } from 'lucide-react';
import MoneyInput from '../../shared/MoneyInput';
import { minorToRubles, rublesToMinor } from '../../shared/depositMoney';
import { errorMessage, OnboardingError } from './onboarding.api';
import { useCommand, useRemote } from './onboarding.hooks';
import { RemoteState } from './OnboardingShared';
import InterimFinanceHistory, {
  type InterimFinanceEntry,
} from './InterimFinanceHistory';
import './finance-shift.css';

const peopleLabels = {
  women: 'Женщины',
  men: 'Мужчины',
  rejected: 'Отказы',
};
type Person = keyof typeof peopleLabels;
const personFields = Object.keys(peopleLabels) as Person[];
const currency = new Intl.NumberFormat('ru-RU');
const maxMinor = 9_223_372_036_854_775_807n;

type Night = { id: string; date: string; status: 'DRAFT' | 'CLOSED' };
type NightList = { nights: Night[] };
type Receipts = {
  available: boolean;
  reliable: boolean;
  amountMinor: string | null;
  cashMinor: string | null;
  cardMinor: string | null;
  allocations: { code: string; name: string; amountMinor: string }[];
  operations?: {
    operationId: string;
    tableNumber?: string | null;
    kind: 'INITIAL' | 'TOPUP';
    amountMinor: string;
    method?: 'CASH' | 'CARD' | 'MIXED' | null;
    cashMinor?: string | null;
    cardMinor?: string | null;
  }[];
};
type Shift = {
  nightId: string;
  date: string;
  reportingModel?: 'AUTOMATIC';
  legacyReportSourcesPending?: boolean;
  manualRevenueMinor?: string | null;
  closeProblems?: ('unclassified' | 'incomplete' | 'receipts' | 'overflow')[];
  interimReports?: InterimFinanceEntry[];
  status: Night['status'];
  editable: boolean;
  revision: string;
  people: Record<Person, number | null>;
  bracelets: {
    id: string;
    name: string | null;
    count: number | null;
    editable?: boolean;
  }[];
  articles: {
    id: string;
    name: string | null;
    amountMinor: string | null;
    editable?: boolean;
    includeInTotal: boolean;
    showSeparately: boolean;
    reportSource?: 'MANUAL' | 'REFERENCE' | 'COUNT' | 'TABLE_RECEIPTS' | null;
  }[];
  receipts: Receipts;
  revenueMinor: string | null;
  reconciliation: {
    articleId: string | null;
    reportedMinor: string | null;
    actualMinor: string | null;
    differenceMinor: string | null;
    ready: boolean;
  };
  reason?: string | null;
};

type Submission = { submission: { nightId: string; id: string } };

type ShiftFields = {
  people: Record<Person, string>;
  bracelets: Record<string, string>;
  articles: Record<string, string>;
};
type ShiftEdit = { revision: string; fields: ShiftFields };
type Confirmation = { revision: string; reason: string; matched: boolean };

function shiftFields(shift: Shift): ShiftFields {
  return {
    people: {
      women: String(shift.people.women ?? ''),
      men: String(shift.people.men ?? ''),
      rejected: String(shift.people.rejected ?? ''),
    },
    bracelets: Object.fromEntries(
      shift.bracelets.map(({ id, count }) => [id, String(count ?? '')]),
    ),
    articles: Object.fromEntries(
      shift.articles.map(({ id, amountMinor, reportSource }) => [
        id,
        amountMinor === null
          ? ''
          : reportSource === 'COUNT'
            ? amountMinor
            : reportAmountText(amountMinor),
      ]),
    ),
  };
}

function reportAmountText(value: string) {
  if (value.length <= 12) return minorToRubles(value);
  if (!/^\d{13,19}$/.test(value)) return '';
  return value.slice(0, -2) + ',' + value.slice(-2);
}

function reportAmountMinor(value: string) {
  const usual = rublesToMinor(value);
  if (usual !== null) return usual;
  const precise = /^(\d{11,17})(?:[.,](\d{0,2}))?$/.exec(value.trim());
  if (!precise) return null;
  const minor = BigInt(precise[1] + (precise[2] ?? '').padEnd(2, '0'));
  return minor <= maxMinor ? minor : null;
}

function formatMoney(value: string | null) {
  if (value === null || !/^-?\d+$/.test(value)) return 'Нет данных';
  const amount = BigInt(value);
  const absolute = amount < 0n ? -amount : amount;
  const cents = absolute % 100n;
  return (
    (amount < 0n ? '−' : '') +
    currency.format(absolute / 100n) +
    (cents ? ',' + String(cents).padStart(2, '0') : '') +
    '\u00a0₽'
  );
}

function describeDifference({
  reportedMinor,
  actualMinor,
  differenceMinor,
}: Shift['reconciliation']) {
  if (
    reportedMinor === null ||
    actualMinor === null ||
    differenceMinor === null ||
    !/^\d+$/.test(reportedMinor) ||
    !/^\d+$/.test(actualMinor)
  )
    return 'Нет данных';
  const difference = BigInt(reportedMinor) - BigInt(actualMinor);
  if (difference === 0n) return 'Суммы совпадают';
  const amount = formatMoney(
    String(difference < 0n ? -difference : difference),
  );
  return `По отчёту на ${amount} ${difference < 0n ? 'меньше' : 'больше'}`;
}

function displayDate(date: string) {
  return date.split('-').reverse().join('.');
}

function countValid(value: string) {
  return /^\d{1,10}$/.test(value) && Number(value) <= 2_147_483_647;
}

function editableEntries(
  rows: { id: string; editable?: boolean }[],
  values: Record<string, string>,
) {
  return rows
    .filter((row) => row.editable !== false)
    .map(({ id }) => [id, values[id]] as const);
}

function ReportRows<Row extends { editable?: boolean }>({
  rows,
  closed,
  layout,
  archiveLabel,
  render,
}: {
  rows: Row[];
  closed: boolean;
  layout: string;
  archiveLabel: string;
  render: (row: Row) => ReactNode;
}) {
  const active = closed ? rows : rows.filter((row) => row.editable !== false);
  const archived = closed ? [] : rows.filter((row) => row.editable === false);
  return (
    <>
      {active.length > 0 && <div className={layout}>{active.map(render)}</div>}
      {archived.length > 0 && (
        <section className="finance-shift-archive" aria-label={archiveLabel}>
          <h3>{archiveLabel}</h3>
          <p>Из прежнего справочника</p>
          <div className={layout}>{archived.map(render)}</div>
        </section>
      )}
    </>
  );
}

function failureText(error: unknown) {
  if (error instanceof OnboardingError) {
    if (
      error.code === 'version_conflict' ||
      error.code === 'shift_report_closed'
    )
      return 'Данные смены изменились. Обновите отчёт и повторите сверку.';
    if (error.code === 'finance_correction_reason_required')
      return 'Укажите причину уменьшения ручных показателей и отправьте снова.';
    if (error.code === 'validation_error')
      return 'Сервер не подтвердил данные сверки. Проверьте отчёт перед повтором.';
  }
  return errorMessage(error);
}

export default function FinanceShiftWorkspace({
  credential,
  clubId,
  clubName,
  back,
  backLabel,
  backDisabled,
  canClose = true,
  reportDirty,
  reportPending,
}: {
  credential: string;
  clubId: string;
  clubName: string;
  back: () => void;
  backLabel: string;
  backDisabled: boolean;
  canClose?: boolean;
  reportDirty: (value: boolean) => void;
  reportPending: (value: boolean) => void;
}) {
  const workspace = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const surface = workspace.current;
    const scroll = surface?.closest('main');
    if (!surface || !scroll) return;
    const viewport = window.visualViewport;
    let frame = 0;
    const revealField = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const field = document.activeElement;
        if (
          !(field instanceof HTMLElement) ||
          !field.matches('input:not([type="checkbox"]), textarea') ||
          !surface.contains(field)
        )
          return;
        const bounds = field.getBoundingClientRect();
        const panel = scroll.getBoundingClientRect();
        const offset = viewport?.offsetTop ?? 0;
        const top = Math.max(panel.top, offset) + 12;
        const bottom =
          Math.min(
            panel.bottom,
            offset + (viewport?.height ?? window.innerHeight),
          ) - 12;
        if (bounds.bottom > bottom) scroll.scrollTop += bounds.bottom - bottom;
        else if (bounds.top < top) scroll.scrollTop -= top - bounds.top;
      });
    };
    surface.addEventListener('focusin', revealField);
    window.addEventListener('resize', revealField);
    viewport?.addEventListener('resize', revealField);
    viewport?.addEventListener('scroll', revealField);
    return () => {
      cancelAnimationFrame(frame);
      surface.removeEventListener('focusin', revealField);
      window.removeEventListener('resize', revealField);
      viewport?.removeEventListener('resize', revealField);
      viewport?.removeEventListener('scroll', revealField);
    };
  }, []);
  const path = '/api/client/clubs/' + clubId + '/finance/shifts';
  const nights = useRemote<NightList>(credential, path, undefined, {
    retainOnForeground: true,
  });
  const [selected, setSelected] = useState('');
  const nightId = selected || nights.data?.nights[0]?.id || '';
  return (
    <div ref={workspace} className="finance-shift">
      <header className="finance-shift-heading">
        <button
          type="button"
          className="ob-button finance-shift-back"
          onClick={back}
          disabled={backDisabled}
          aria-label={backLabel}
        >
          <ArrowLeft size={21} aria-hidden="true" />
        </button>
        <div>
          <p>{clubName}</p>
          <h1>Финансовая смена</h1>
        </div>
      </header>
      <RemoteState {...nights} />
      {nights.data && !nights.data.nights.length && (
        <p className="po-notice">Начавшихся смен пока нет.</p>
      )}
      {nightId && (
        <ShiftReport
          key={nightId}
          credential={credential}
          path={path}
          nightId={nightId}
          canClose={canClose}
          choices={nights.data?.nights ?? []}
          reportDirty={reportDirty}
          reportPending={reportPending}
          select={setSelected}
          refreshNights={nights.revalidate}
        />
      )}
    </div>
  );
}

function ShiftReport({
  canClose,
  credential,
  path,
  nightId,
  choices,
  select,
  refreshNights,
  reportDirty,
  reportPending,
}: {
  credential: string;
  path: string;
  nightId: string;
  canClose: boolean;
  choices: Night[];
  select: (value: string) => void;
  refreshNights: () => void;
  reportDirty: (value: boolean) => void;
  reportPending: (value: boolean) => void;
}) {
  const remote = useRemote<Shift>(credential, path + '/' + nightId, undefined, {
    retainOnForeground: true,
    onSuccess: (data) => {
      if (data.nightId !== nightId) throw new OnboardingError(404, 'not_found');
    },
  });
  const [accepted, setAccepted] = useState<{ from: string; shift: Shift }>();
  const [edit, setEdit] = useState<ShiftEdit>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [stale, setStale] = useState(false);
  const [correctionReason, setCorrectionReason] = useState('');
  const [sent, setSent] = useState(false);
  const review = useRef<HTMLElement>(null);
  const attention = useRef<HTMLDivElement>(null);
  const command = useCommand<Shift | Submission>(credential, {
    onError: (error) => {
      if (
        error instanceof OnboardingError &&
        [
          'version_conflict',
          'shift_report_closed',
          'validation_error',
        ].includes(error.code)
      ) {
        setStale(true);
        setConfirmation(undefined);
      }
    },
  });
  const shift =
    accepted && (remote.loading || remote.data?.revision === accepted.from)
      ? accepted.shift
      : remote.data;
  const automatic = shift?.reportingModel === 'AUTOMATIC';
  const closed = shift?.status === 'CLOSED';
  const editable = Boolean(shift?.editable && !closed);
  const dirty = Boolean(edit && !closed);
  useEffect(() => {
    reportDirty(dirty);
    reportPending(command.blocked);
    return () => {
      reportDirty(false);
      reportPending(false);
    };
  }, [command.blocked, dirty, reportDirty, reportPending]);

  const staleEdit = Boolean(shift && edit && shift.revision !== edit.revision);
  const differentReview = Boolean(
    shift && confirmation && shift.revision !== confirmation.revision,
  );
  const blocked =
    command.blocked ||
    remote.revalidating ||
    remote.loading ||
    Boolean(remote.error);
  const mustRefresh = stale || staleEdit || differentReview;
  useEffect(() => {
    if (mustRefresh || command.unknown) attention.current?.focus();
  }, [command.unknown, mustRefresh]);
  const fields = shift ? (edit?.fields ?? shiftFields(shift)) : undefined;
  const bracelets =
    shift && fields ? editableEntries(shift.bracelets, fields.bracelets) : [];
  const articles =
    shift && fields ? editableEntries(shift.articles, fields.articles) : [];
  const valid =
    fields &&
    Object.values(fields.people).every(countValid) &&
    bracelets.every(([, value]) => countValid(value)) &&
    articles.every(([id, value]) =>
      shift?.articles.find((row) => row.id === id)?.reportSource === 'COUNT'
        ? countValid(value)
        : reportAmountMinor(value) !== null,
    );
  const reasonRequired =
    automatic &&
    Boolean(
      shift &&
        fields &&
        ((Object.keys(fields.people) as Person[]).some(
          (key) =>
            shift.people[key] !== null &&
            Number(fields.people[key]) < Number(shift.people[key]),
        ) ||
          bracelets.some(
            ([id, value]) =>
              Number(value) <
              Number(
                shift.bracelets.find((item) => item.id === id)?.count ?? 0,
              ),
          ) ||
          articles.some(([id, value]) => {
            const row = shift.articles.find((item) => item.id === id);
            const amount =
              row?.reportSource === 'COUNT'
                ? BigInt(countValid(value) ? value : '0')
                : reportAmountMinor(value);
            return (
              row?.amountMinor != null &&
              amount !== null &&
              amount < BigInt(row.amountMinor)
            );
          })),
    );
  const canSend =
    (automatic || dirty) &&
    !shift?.closeProblems?.includes('unclassified') &&
    (!reasonRequired || !!correctionReason.trim());

  const clearDraft = () => {
    setAccepted(undefined);
    setEdit(undefined);
    setConfirmation(undefined);
    setStale(false);
    setCorrectionReason('');
    setSent(false);
    command.reset();
  };
  const changeNight = (value: string) => {
    if (
      command.blocked ||
      (dirty &&
        !window.confirm('Есть несохранённые изменения. Выбрать другую ночь?'))
    )
      return;
    clearDraft();
    select(value);
  };
  const reload = () => {
    if (
      command.blocked ||
      (dirty &&
        !window.confirm('Обновить данные без сохранения введённых значений?'))
    )
      return;
    clearDraft();
    remote.refresh();
  };

  const change = (section: keyof ShiftFields, id: string, value: string) => {
    if (!shift || !fields || !editable) return;
    const original = shiftFields(shift);
    const updated = {
      ...fields,
      [section]: { ...fields[section], [id]: value },
    };
    setEdit(
      JSON.stringify(updated) === JSON.stringify(original)
        ? undefined
        : { revision: edit?.revision ?? shift.revision, fields: updated },
    );
    setConfirmation(undefined);
  };
  const accept = (
    result: Shift | Submission,
    from: string,
    action: 'save' | 'close',
  ) => {
    if ('submission' in result) throw new OnboardingError(0, 'unknown_outcome');
    if (
      result.nightId !== nightId ||
      (action === 'close' && result.status !== 'CLOSED')
    )
      throw new OnboardingError(0, 'unknown_outcome');
    setAccepted({ from, shift: result });
    setEdit(undefined);
    setConfirmation(undefined);
    setStale(false);
    remote.revalidate();
    refreshNights();
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (
      !shift ||
      !fields ||
      !valid ||
      !canSend ||
      !editable ||
      blocked ||
      mustRefresh
    )
      return;
    command.run(
      path,
      {
        action: automatic ? 'submit' : 'save',
        ...(automatic && correctionReason.trim()
          ? { reason: correctionReason.trim() }
          : {}),
        nightId,
        revision: shift.revision,
        people: Object.fromEntries(
          Object.entries(fields.people).map(([name, value]) => [
            name,
            Number(value),
          ]),
        ),
        bracelets: Object.fromEntries(
          bracelets.map(([id, value]) => [id, Number(value)]),
        ),
        articles: Object.fromEntries(
          articles.map(([id, value]) => [
            id,
            shift.articles.find((item) => item.id === id)?.reportSource ===
            'COUNT'
              ? String(Number(value))
              : String(reportAmountMinor(value)),
          ]),
        ),
      },
      (result) => {
        if (!automatic) return accept(result, shift.revision, 'save');
        if (
          !('submission' in result) ||
          result.submission.nightId !== nightId
        ) {
          throw new OnboardingError(0, 'unknown_outcome');
        }
        setAccepted(undefined);
        setEdit(undefined);
        setCorrectionReason('');
        setSent(true);
        remote.refresh();
      },
    );
  };

  const comparisonArticle = shift?.articles.find(
    ({ id }) => id === shift.reconciliation.articleId,
  );
  const canReview = Boolean(
    canClose && shift &&
      (automatic
        ? shift.closeProblems?.length === 0 && shift.revenueMinor !== null
        : shift.reconciliation.ready &&
          comparisonArticle?.name &&
          shift.reconciliation.differenceMinor !== null) &&
      editable &&
      !dirty &&
      !blocked &&
      !mustRefresh,
  );
  const needsReason = Boolean(
    !automatic &&
      shift?.reconciliation.differenceMinor &&
      shift.reconciliation.differenceMinor !== '0',
  );
  const close = (event: FormEvent) => {
    event.preventDefault();
    if (
      !shift ||
      !confirmation?.matched ||
      (!automatic && !comparisonArticle) ||
      !canReview ||
      (needsReason && !confirmation.reason.trim())
    )
      return;
    command.run(
      path,
      {
        action: 'close',
        nightId,
        revision: confirmation.revision,
        confirmed: true,
        ...(!automatic && comparisonArticle
          ? { reconciliationArticleId: comparisonArticle.id }
          : {}),
        ...(needsReason ? { reason: confirmation.reason.trim() } : {}),
      },
      (result) => accept(result, shift.revision, 'close'),
    );
  };

  return (
    <>
      <div className="finance-shift-context">
        <label>
          Операционная ночь
          <select
            value={nightId}
            disabled={command.blocked}
            onChange={(event) => changeNight(event.target.value)}
          >
            {choices.map((night) => (
              <option key={night.id} value={night.id}>
                {displayDate(night.date)}
                {night.status === 'CLOSED' ? ' · закрыта' : ''}
              </option>
            ))}
          </select>
        </label>
        {shift && (
          <span
            className="finance-shift-badge"
            data-state={closed ? 'closed' : 'draft'}
          >
            {closed ? 'Закрыта' : 'Открыта'}
          </span>
        )}
      </div>
      <RemoteState {...remote} />
      {mustRefresh && !command.unknown && (
        <div ref={attention} tabIndex={-1} className="po-notice" role="alert">
          Сверка устарела. Обновите отчёт и проверьте данные повторно.
          <button
            type="button"
            className="ob-button"
            disabled={command.saving}
            onClick={reload}
          >
            Обновить отчёт
          </button>
        </div>
      )}
      {command.unknown && (
        <div ref={attention} tabIndex={-1} className="po-notice" role="alert">
          Результат команды пока неизвестен. Повтор отправляет ту же команду.
          <button
            type="button"
            className="ob-button"
            onClick={() => command.retry()}
          >
            Уточнить результат
          </button>
        </div>
      )}
      {command.error && !command.unknown && !mustRefresh && (
        <p className="po-notice" role="alert">
          {failureText(command.error)}
        </p>
      )}
      {shift && fields && (
        <>
          {shift.legacyReportSourcesPending !== undefined && (
            <p className="po-notice">
              Эта смена работает по прежнему порядку. Поступления из журнала
              столов используются для сверки и автоматически в выручку этой
              смены не добавляются.
              {shift.legacyReportSourcesPending
                ? ' Попросите сотрудника с правом настройки указать источники в финансовом шаблоне клуба.'
                : ' Настроенные источники применятся к следующим сменам.'}
            </p>
          )}
          <form className="finance-shift-sections" onSubmit={save}>
            <fieldset
              className="po-card finance-shift-card"
              disabled={!editable || blocked || mustRefresh}
            >
              <legend>Посетители</legend>
              <div className="finance-shift-counts">
                {personFields.map((name) => (
                  <label key={name}>
                    <span>{peopleLabels[name]}</span>
                    <input
                      aria-label={
                        name === 'rejected' ? 'Отказы во входе' : undefined
                      }
                      inputMode="numeric"
                      value={fields.people[name]}
                      maxLength={10}
                      onChange={(event) =>
                        change('people', name, event.target.value)
                      }
                    />
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset
              className="po-card finance-shift-card"
              disabled={!editable || blocked || mustRefresh}
            >
              <legend>Браслеты</legend>
              {shift.bracelets.length ? (
                <ReportRows
                  rows={shift.bracelets}
                  closed={closed}
                  layout="finance-shift-counts"
                  archiveLabel="Архивные браслеты"
                  render={({ id, name, editable: rowEditable }) => (
                    <label key={id}>
                      <span>{name ?? 'Тип браслета неизвестен'}</span>
                      <input
                        inputMode="numeric"
                        value={fields.bracelets[id] ?? ''}
                        maxLength={10}
                        disabled={rowEditable === false}
                        onChange={(event) =>
                          change('bracelets', id, event.target.value)
                        }
                      />
                    </label>
                  )}
                />
              ) : (
                <p className="po-muted">В справочнике нет доступных типов.</p>
              )}
            </fieldset>
            <fieldset
              className="po-card finance-shift-card"
              disabled={!editable || blocked || mustRefresh}
            >
              <legend>Статьи выручки</legend>
              {automatic && (
                <p>
                  Вносите накопительно с начала смены только то, что ещё не
                  учтено автоматически.
                </p>
              )}
              {shift.articles.length ? (
                <ReportRows
                  rows={shift.articles}
                  closed={closed}
                  layout="finance-shift-articles"
                  archiveLabel="Архивные статьи"
                  render={({
                    id,
                    name,
                    includeInTotal,
                    showSeparately,
                    reportSource,
                    editable: rowEditable,
                  }) => (
                    <label key={id}>
                      <span>
                        {name ?? 'Статья без названия'}
                        <small>
                          {includeInTotal
                            ? 'Входит в общую выручку'
                            : showSeparately
                              ? 'Отдельный показатель'
                              : 'Не входит в общую выручку'}
                        </small>
                      </span>
                      {reportSource === 'COUNT' ? (
                        <input
                          aria-label={name ?? 'Показатель без названия'}
                          inputMode="numeric"
                          value={fields.articles[id] ?? ''}
                          disabled={rowEditable === false}
                          onChange={(event) =>
                            change('articles', id, event.target.value)
                          }
                        />
                      ) : (
                        <MoneyInput
                          aria-label={name ?? 'Статья без названия'}
                          value={fields.articles[id] ?? ''}
                          disabled={rowEditable === false}
                          onChange={(event) =>
                            change('articles', id, event.target.value)
                          }
                        />
                      )}
                    </label>
                  )}
                />
              ) : (
                <p className="po-muted">В справочнике нет доступных статей.</p>
              )}
              <dl className="finance-shift-data">
                <div>
                  <dt>Общая выручка по отчёту</dt>
                  <dd>{formatMoney(shift.revenueMinor)}</dd>
                </div>
              </dl>
            </fieldset>
            {editable && automatic && (
              <label>
                Причина исправления
                <textarea
                  maxLength={500}
                  required={reasonRequired}
                  value={correctionReason}
                  onChange={(event) => setCorrectionReason(event.target.value)}
                />
              </label>
            )}
            {editable && (
              <button
                className="po-primary"
                type="submit"
                disabled={!valid || !canSend || blocked || mustRefresh}
              >
                {command.saving && !confirmation
                  ? 'Сохраняем…'
                  : automatic
                    ? 'Отправить показатели'
                    : 'Сохранить отчёт'}
              </button>
            )}
          </form>
          {sent && !closed && (
            <p role="status">Показатели отправлены. Смена открыта.</p>
          )}
          {automatic && (
            <InterimFinanceHistory rows={shift.interimReports ?? []} />
          )}
          <section
            className="po-card finance-shift-card"
            aria-label="Поступления по столам"
          >
            <h2>Поступления по столам</h2>
            {!shift.receipts.available && (
              <p className="po-notice">Данные о поступлениях недоступны.</p>
            )}
            {shift.receipts.available && !shift.receipts.reliable && (
              <p className="po-notice">
                В журнале есть неполные или несогласованные записи.
              </p>
            )}
            <dl className="finance-shift-data">
              <div>
                <dt>
                  {closed
                    ? 'Фактически получено на закрытии'
                    : 'Фактически получено'}
                </dt>
                <dd>{formatMoney(shift.receipts.amountMinor)}</dd>
              </div>
              <div>
                <dt>Наличные</dt>
                <dd>{formatMoney(shift.receipts.cashMinor)}</dd>
              </div>
              <div>
                <dt>Карта</dt>
                <dd>{formatMoney(shift.receipts.cardMinor)}</dd>
              </div>
            </dl>
            {shift.receipts.allocations.length > 0 && (
              <>
                <h3>Распределение по категориям</h3>
                <dl className="finance-shift-data">
                  {shift.receipts.allocations.map(
                    ({ code, name, amountMinor }) => (
                      <div key={code + ':' + name}>
                        <dt>{name}</dt>
                        <dd>{formatMoney(amountMinor)}</dd>
                      </div>
                    ),
                  )}
                </dl>
              </>
            )}
            {Boolean(shift.receipts.operations?.length) && (
              <details className="finance-shift-postings">
                <summary>Денежные операции столов</summary>
                <ul>
                  {shift.receipts.operations?.map((operation) => (
                    <li key={operation.operationId}>
                      <strong>
                        {operation.kind === 'TOPUP' ? 'Доплата' : 'Депозит'} ·{' '}
                        {formatMoney(operation.amountMinor)}
                      </strong>
                      <span>
                        {operation.tableNumber
                          ? 'Стол №' + operation.tableNumber + ' · '
                          : ''}
                        {operation.method === 'MIXED'
                          ? 'Наличные ' +
                            formatMoney(operation.cashMinor ?? null) +
                            ' / карта ' +
                            formatMoney(operation.cardMinor ?? null)
                          : operation.method === 'CASH'
                            ? 'Наличные'
                            : operation.method === 'CARD'
                              ? 'Карта'
                              : 'Способ оплаты не указан'}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
          <section
            ref={review}
            className="po-card finance-shift-card"
            aria-label={automatic ? 'Итог перед закрытием' : 'Сверка отчёта'}
          >
            <h2>
              <ClipboardCheck size={19} aria-hidden="true" />
              {automatic ? 'Итог перед закрытием' : 'Сверка отчёта'}
            </h2>
            {automatic ? (
              <>
                <dl className="finance-shift-data">
                  <div>
                    <dt>Ручная выручка</dt>
                    <dd>{formatMoney(shift.manualRevenueMinor ?? null)}</dd>
                  </div>
                  <div>
                    <dt>Поступления по столам</dt>
                    <dd>{formatMoney(shift.receipts.amountMinor)}</dd>
                  </div>
                  <div>
                    <dt>Общая выручка</dt>
                    <dd>{formatMoney(shift.revenueMinor)}</dd>
                  </div>
                </dl>
                {shift.closeProblems?.map((problem) => (
                  <p className="po-notice" key={problem}>
                    {
                      {
                        unclassified:
                          'В шаблоне есть статьи без указанного источника.',
                        incomplete:
                          'Заполните обязательные показатели и отправьте их. Введите 0, если показатель подтверждён.',
                        receipts:
                          'Журнал поступлений неполон или недоступен. Закрытие заблокировано.',
                        overflow: 'Итог превышает допустимый размер суммы.',
                      }[problem]
                    }
                  </p>
                ))}
              </>
            ) : (
              <dl className="finance-shift-data">
                <div>
                  <dt>
                    {comparisonArticle?.name
                      ? 'По отчёту · ' + comparisonArticle.name
                      : 'Отдельный показатель по отчёту'}
                  </dt>
                  <dd>{formatMoney(shift.reconciliation.reportedMinor)}</dd>
                </div>
                <div>
                  <dt>Поступления по столам</dt>
                  <dd>{formatMoney(shift.reconciliation.actualMinor)}</dd>
                </div>
                <div>
                  <dt>Расхождение</dt>
                  <dd>{describeDifference(shift.reconciliation)}</dd>
                </div>
              </dl>
            )}
            {closed ? (
              <p className="po-notice">
                {shift.receipts.available
                  ? 'Смена закрыта. Исходные данные закрытия сохранены.'
                  : 'Смена закрыта. Исходный срез поступлений для этой смены недоступен.'}
              </p>
            ) : automatic ? null : shift.reconciliation.ready &&
              comparisonArticle?.name ? (
              <p className="po-muted">
                {dirty
                  ? 'Сохраните изменения перед сверкой.'
                  : needsReason
                    ? 'Для закрытия укажите причину расхождения.'
                    : 'Указанные в отчёте поступления совпали с журналом.'}
              </p>
            ) : (
              <p className="po-notice">
                Данных для однозначной сверки недостаточно. Закрытие недоступно.
              </p>
            )}
            {closed && shift.reason && (
              <p>Причина расхождения: {shift.reason}</p>
            )}
            {!closed && !canClose && <p>Для закрытия смены нужно отдельное разрешение.</p>}
            {!closed && canClose && (!confirmation || mustRefresh) && (
              <button
                type="button"
                className="po-primary"
                disabled={!canReview}
                onClick={() => {
                  setConfirmation({
                    revision: shift.revision,
                    reason: '',
                    matched: false,
                  });
                  review.current?.scrollIntoView({ block: 'nearest' });
                }}
              >
                Перейти к закрытию
              </button>
            )}
            {!closed && canClose &&
              confirmation &&
              (automatic || comparisonArticle?.name) &&
              !mustRefresh && (
                <form className="finance-shift-confirm" onSubmit={close}>
                  <p>
                    После подтверждения отчёт и исходные итоги смены будут
                    зафиксированы.
                  </p>
                  <label className="finance-shift-attestation">
                    <input
                      type="checkbox"
                      checked={confirmation.matched}
                      disabled={blocked}
                      onChange={(event) =>
                        setConfirmation({
                          ...confirmation,
                          matched: event.target.checked,
                        })
                      }
                    />
                    {automatic ? (
                      <span>
                        Подтверждаю окончательные суммы и закрытие смены.
                      </span>
                    ) : (
                      <span>
                        Подтверждаю назначение статьи «{comparisonArticle?.name}
                        »: в неё вносят поступления по столам за эту ночь.
                        <small>
                          Это подтверждение выбора статьи. Результат сверки
                          показан выше.
                        </small>
                      </span>
                    )}
                  </label>
                  {needsReason && (
                    <label>
                      Причина расхождения
                      <textarea
                        required
                        maxLength={500}
                        value={confirmation.reason}
                        disabled={blocked}
                        onChange={(event) =>
                          setConfirmation({
                            ...confirmation,
                            reason: event.target.value,
                          })
                        }
                      />
                    </label>
                  )}
                  <button
                    type="submit"
                    className="po-primary"
                    disabled={
                      !canReview ||
                      !confirmation.matched ||
                      (needsReason && !confirmation.reason.trim())
                    }
                  >
                    {command.saving ? 'Закрываем…' : 'Подтвердить закрытие'}
                  </button>
                  <button
                    type="button"
                    className="ob-button"
                    disabled={command.blocked}
                    onClick={() => setConfirmation(undefined)}
                  >
                    Отмена
                  </button>
                </form>
              )}
          </section>
        </>
      )}
    </>
  );
}
