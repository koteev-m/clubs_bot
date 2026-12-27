import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  CalendarDays,
  ChevronDown,
  History,
  ListChecks,
  Lock,
  MoreHorizontal,
  Send,
} from 'lucide-react';
import { errorMessage, OnboardingError } from './onboarding.api';
import { useCommand, useRemote } from './onboarding.hooks';
import { RemoteState } from './OnboardingShared';
import InterimFinanceHistory from './InterimFinanceHistory';
import FinanceForm, { initialTools, missingFields } from './FinanceForm';
import { FinanceReview, FinanceTotals } from './FinanceTotals';
import {
  type Night,
  type NightList,
  type Person,
  type Shift,
  type Submission,
  type ShiftEdit,
  type Confirmation,
  type ShiftFields,
  shiftFields,
  displayDate,
  countValid,
  reportAmountMinor,
  formatMoney,
  editableEntries,
  journalKnown,
} from './financeShift';
import './finance-shift.css';

export type FinanceMemory = { club: string; night: string; top: number };
type Navigation = {
  clubName: string;
  back: () => void;
  backLabel: string;
  backDisabled: boolean;
  remember: MutableRefObject<FinanceMemory | undefined>;
  reportBack: MutableRefObject<(() => boolean) | undefined>;
  links?: ReactNode;
};
function FinanceHeading({
  nav,
  shift,
  checkingClose,
  open,
  more,
}: {
  nav: Navigation;
  shift?: Shift;
  checkingClose?: boolean;
  open?: boolean;
  more?: () => void;
}) {
  const closed = shift?.status === 'CLOSED';
  return (
    <header className="fin-head">
      <button
        type="button"
        className="finance-shift-back"
        aria-label={nav.backLabel}
        disabled={nav.backDisabled}
        onClick={nav.back}
      >
        <ArrowLeft size={20} />
      </button>
      <div>
        <strong>{nav.clubName}</strong>
        <h1>Финансовая смена{shift?.shiftId ? ' №' + shift.shiftId : ''}</h1>
      </div>
      {shift && (
        <span className="fin-badge" data-closed={closed}>
          {closed ? 'Закрыта' : checkingClose ? 'Нет ответа' : 'Открыта'}
        </span>
      )}
      {more && (
        <button
          type="button"
          aria-label="Ещё"
          aria-expanded={open}
          onClick={more}
        >
          <MoreHorizontal size={20} />
        </button>
      )}
    </header>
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
  canClose = false,
  profileUnverified,
  reportDirty,
  reportPending,
  ...nav
}: Navigation & {
  credential: string;
  clubId: string;
  canClose?: boolean;
  profileUnverified: boolean;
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
            Math.min(
              panel.bottom,
              surface.querySelector('.fin-actions')?.getBoundingClientRect()
                .top ?? panel.bottom,
            ),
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
    // A temporary directory failure must not unmount a pending command or a draft.
    // A denial still drops the directory and all of its protected state.
    retainOnFailure: true,
    retainOnForeground: true,
  });

  const [selected, setSelected] = useState('');
  const memory = nav.remember;
  const previous = memory.current?.club === clubId ? memory.current.night : '';
  const nightId =
    selected ||
    nights.data?.nights.find((n) => n.id === previous)?.id ||
    nights.data?.nights[0]?.id ||
    '';
  // Once a night has opened, a foreground refresh must not move a draft to a different night.
  useLayoutEffect(() => {
    if (!nightId) return;
    if (!selected) setSelected(nightId);
    if (memory.current?.club !== clubId || memory.current.night !== nightId)
      memory.current = { club: clubId, night: nightId, top: 0 };
  }, [clubId, memory, nightId, selected]);
  const allowed = nights.data?.nights.some((n) => n.id === nightId);
  return (
    <div ref={workspace} className="finance-shift">
      {!allowed && <FinanceHeading nav={nav} />}
      <RemoteState {...nights} />
      {nights.data && !nights.data.nights.length && (
        <p className="po-notice">Начавшихся смен пока нет.</p>
      )}
      {nights.data && !allowed && nights.data.nights.length > 0 && (
        <button
          className="ob-button"
          onClick={() => setSelected(nights.data!.nights[0].id)}
        >
          Смена недоступна. Открыть последнюю
        </button>
      )}
      {allowed && (
        <ShiftReport
          key={nightId}
          nav={nav}
          credential={credential}
          path={path}
          nightId={nightId}
          canClose={canClose}
          unverified={
            profileUnverified ||
            nights.stale ||
            nights.revalidating ||
            Boolean(nights.error)
          }
          choices={nights.data?.nights ?? []}
          reportDirty={reportDirty}
          reportPending={reportPending}
          select={setSelected}
          refreshNights={nights.revalidate}
        />
      )}
      {!allowed && nav.links}
    </div>
  );
}

function ShiftReport({
  nav,
  canClose,
  unverified,
  credential,
  path,
  nightId,
  choices,
  select,
  refreshNights,
  reportDirty,
  reportPending,
}: {
  nav: Navigation;
  credential: string;
  path: string;
  nightId: string;
  canClose: boolean;
  unverified: boolean;
  choices: Night[];
  select: (value: string) => void;
  refreshNights: () => void;
  reportDirty: (value: boolean) => void;
  reportPending: (value: boolean) => void;
}) {
  const [closing, setClosing] = useState(false);
  const checkingStatus = useRef(false);
  const remote = useRemote<Shift>(credential, path + '/' + nightId, undefined, {
    retainOnForeground: true,
    onSuccess: (data) => {
      if (data.nightId !== nightId) throw new OnboardingError(404, 'not_found');
      // An explicit status check can release the form, never attest to the lost close.
      if (checkingStatus.current && !canClose && command.acknowledgeUnknown()) {
        setClosing(false);
        setAccepted(undefined);
        setConfirmation(undefined);
        refreshNights();
      }
      checkingStatus.current = false;
    },
    onError: () => {
      checkingStatus.current = false;
    },
  });
  const [accepted, setAccepted] = useState<{ from: string; shift: Shift }>();
  const [edit, setEdit] = useState<ShiftEdit>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [stale, setStale] = useState(false);
  const [correctionReason, setCorrectionReason] = useState('');
  const [sent, setSent] = useState(false);
  const [reasonRequested, requestReason] = useState(false);
  const [tools, setTools] = useState(initialTools);
  const [menu, showMenu] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const restoreTop = useRef<number>();
  const initialPosition = useRef(false);
  const currentScroll = () => panel.current?.closest('main');
  const jump = (id: string) => {
    showMenu(false);
    requestAnimationFrame(() => {
      const target = document.getElementById(id);
      target?.scrollIntoView({ block: 'start' });
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement
      )
        target.focus({ preventScroll: true });
    });
  };

  const attention = useRef<HTMLDivElement>(null);
  const command = useCommand<Shift | Submission>(credential, {
    canSend: (body) =>
      !('action' in body && body.action === 'close') || canClose,
    onError: (error) => {
      if (
        error instanceof OnboardingError &&
        error.code === 'finance_correction_reason_required'
      )
        requestReason(true);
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
  const dirty = Boolean((edit || correctionReason.trim()) && !closed);
  useEffect(() => {
    reportDirty(dirty);
    reportPending(command.blocked);
    return () => {
      reportDirty(false);
      reportPending(false);
    };
  }, [command.blocked, dirty, reportDirty, reportPending]);

  const staleEdit = Boolean(
    !closed && shift && edit && shift.revision !== edit.revision,
  );
  const differentReview = Boolean(
    shift && confirmation && shift.revision !== confirmation.revision,
  );
  const waitingForRead =
    unverified ||
    remote.revalidating ||
    remote.loading ||
    Boolean(remote.error);
  const blocked = command.blocked || waitingForRead;
  const readOnlyClose = command.unknown && closing && !canClose;
  const mustRefresh = stale || staleEdit || differentReview;
  useEffect(() => {
    if (mustRefresh || command.unknown || command.error)
      attention.current?.focus();
  }, [command.unknown, command.error, mustRefresh]);
  const fields = shift
    ? !closed && edit
      ? edit.fields
      : shiftFields(shift)
    : undefined;
  const bracelets =
    shift && fields ? editableEntries(shift.bracelets, fields.bracelets) : [];
  const articles =
    shift && fields
      ? editableEntries(
          shift.articles.filter((row) => row.reportSource !== 'TABLE_RECEIPTS'),
          fields.articles,
        )
      : [];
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
    reasonRequested ||
    (automatic &&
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
      ));
  const canSend =
    (automatic || dirty) &&
    !shift?.closeProblems?.includes('unclassified') &&
    (!reasonRequired || !!correctionReason.trim());

  const clearDraft = () => {
    setClosing(false);
    setTools(initialTools);
    showMenu(false);
    setAccepted(undefined);
    setEdit(undefined);
    setConfirmation(undefined);
    setStale(false);
    requestReason(false);
    setCorrectionReason('');
    setSent(false);
    command.reset();
  };
  const changeNight = (value: string) => {
    if (
      unverified ||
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
    setSent(false);
    if (JSON.stringify(updated) === JSON.stringify(original))
      setCorrectionReason('');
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
    restoreTop.current = 0;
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
    setClosing(false);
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
        requestReason(false);
        setTools(initialTools);
        const viewport = currentScroll();
        if (viewport) viewport.scrollTop = 0;
        remote.refresh();
      },
    );
  };

  const comparisonArticle = shift?.articles.find(
    ({ id }) => id === shift.reconciliation.articleId,
  );
  const canReview = Boolean(
    canClose &&
      shift &&
      journalKnown(shift) &&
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
    setClosing(true);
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

  const reviewing = Boolean(
    confirmation && canClose && !closed && !mustRefresh,
  );
  const root = nav.remember;
  useLayoutEffect(() => {
    if (!shift || initialPosition.current) return;
    initialPosition.current = true;
    const scroll = currentScroll();
    if (scroll && root.current?.night === nightId)
      scroll.scrollTop = root.current.top;
  }, [shift, nightId, root]);
  useLayoutEffect(() => {
    const scroll = currentScroll();
    if (!scroll) return;
    if (reviewing || command.unknown) {
      // Returning from confirmation must not scroll past a pending result.
      if (!reviewing) restoreTop.current = undefined;
      scroll.scrollTop = 0;
    } else if (restoreTop.current !== undefined) {
      scroll.scrollTop = restoreTop.current;
      restoreTop.current = undefined;
    }
  }, [reviewing, command.unknown]);
  useLayoutEffect(() => {
    const handler = () => {
      if (command.blocked) return true;
      if (reviewing) {
        setConfirmation(undefined);
        return true;
      }
      if (menu) {
        showMenu(false);
        return true;
      }
      if (tools.open) {
        setTools(initialTools);
        return true;
      }
      const scroll = currentScroll();
      if (root.current && scroll) root.current.top = scroll.scrollTop;
      return false;
    };
    nav.reportBack.current = handler;
    return () => {
      nav.reportBack.current = undefined;
    };
  });
  useEffect(() => {
    if (!canClose || closed || mustRefresh) setConfirmation(undefined);
  }, [canClose, closed, mustRefresh]);
  const count = shift && fields ? missingFields(shift, fields) : 0;
  const reports = shift?.interimReports ?? [];
  const disableInputs = !editable || blocked || mustRefresh;
  const openReview = () => {
    if (!canReview || !shift) return;
    restoreTop.current = currentScroll()?.scrollTop;
    showMenu(false);
    setConfirmation({ revision: shift.revision, reason: '', matched: false });
  };
  const notice = waitingForRead
    ? 'Дождитесь обновления данных'
    : mustRefresh
      ? 'Нужно обновить отчёт'
      : command.unknown
        ? 'Результат неизвестен'
        : !canClose
          ? 'Закрывает уполномоченный сотрудник'
          : dirty
            ? automatic
              ? 'Отправьте изменения перед закрытием'
              : 'Сохраните отчёт перед закрытием'
            : canReview
              ? needsReason
                ? 'Для закрытия нужна причина'
                : automatic
                  ? 'Можно закрыть · отправка создаст отчёт'
                  : 'Можно закрыть смену'
              : !shift || !journalKnown(shift)
                ? 'Проверьте журнал столов'
                : automatic
                  ? 'Закрытие пока недоступно'
                  : 'Проверьте сверку';
  return (
    <>
      <div ref={panel} className="fin-top">
        <FinanceHeading
          nav={{
            ...nav,
            backLabel: reviewing ? 'Отмена закрытия' : nav.backLabel,
          }}
          shift={shift}
          checkingClose={closing && command.unknown}
          open={menu}
          more={reviewing ? undefined : () => showMenu(!menu)}
        />
        {menu && (
          <div className="fin-menu">
            <button type="button" onClick={reload} disabled={command.blocked}>
              Обновить данные
            </button>
            {shift && (
              <button type="button" onClick={() => jump('fin-journal')}>
                Поступления по столам
              </button>
            )}
            {nav.links}
          </div>
        )}
        <div className="finance-shift-context">
          <label>
            <CalendarDays size={17} aria-hidden />
            Ночь{' '}
            {displayDate(choices.find((n) => n.id === nightId)?.date ?? '')}
            <ChevronDown size={15} aria-hidden />
            <select
              aria-label="Операционная ночь"
              value={nightId}
              disabled={unverified || command.blocked || reviewing}
              onChange={(event) => changeNight(event.target.value)}
            >
              {choices.map((n) => (
                <option key={n.id} value={n.id}>
                  {displayDate(n.date)}
                  {n.status === 'CLOSED' ? ' · закрыта' : ''}
                </option>
              ))}
            </select>
          </label>
          {shift &&
            !reviewing &&
            (automatic ? (
              <button type="button" onClick={() => jump('fin-history')}>
                <History size={17} aria-hidden />
                Отчёты · {reports.length}
              </button>
            ) : (
              <button type="button" onClick={() => jump('fin-journal')}>
                <ListChecks size={17} aria-hidden />
                Сверка
              </button>
            ))}
        </div>
      </div>
      <RemoteState {...remote} />
      {mustRefresh && !command.unknown && (
        <div
          ref={attention}
          tabIndex={-1}
          className="po-notice fin-action-notice"
          role="alert"
        >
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
        <div
          ref={attention}
          tabIndex={-1}
          className="po-notice fin-action-notice"
          role="alert"
        >
          {readOnlyClose
            ? closed
              ? 'Смена закрыта. Ответ на вашу команду не получен. Проверка обновит данные без повтора закрытия.'
              : 'Результат закрытия неизвестен. Сейчас нет права закрыть смену. Можно проверить её состояние без повтора команды.'
            : 'Результат команды пока неизвестен. Повтор отправляет ту же команду.'}
          <button
            type="button"
            className="ob-button"
            disabled={waitingForRead}
            onClick={() => {
              if (readOnlyClose) {
                checkingStatus.current = true;
                remote.revalidate();
              } else command.retry();
            }}
          >
            {readOnlyClose ? 'Проверить состояние смены' : 'Уточнить результат'}
          </button>
        </div>
      )}
      {command.error && !command.unknown && !mustRefresh && (
        <div ref={attention} tabIndex={-1} className="po-notice" role="alert">
          {failureText(command.error)}
        </div>
      )}

      {shift &&
        fields &&
        (reviewing && confirmation ? (
          <section
            className="po-card finance-shift-card"
            aria-label="Итог перед закрытием"
          >
            <FinanceReview shift={shift} article={comparisonArticle?.name} />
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
                  <span>Подтверждаю окончательные суммы и закрытие смены.</span>
                ) : (
                  <span>
                    Подтверждаю назначение статьи «{comparisonArticle?.name}
                    »: в неё вносят поступления по столам за эту ночь.
                    <small>
                      Это подтверждение выбора статьи. Результат сверки показан
                      выше.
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
          </section>
        ) : (
          <>
            {sent && !closed && (
              <p className="po-notice" role="status">
                Показатели отправлены. Смена открыта.
              </p>
            )}
            <FinanceTotals
              shift={shift}
              fields={fields}
              dirty={dirty && !mustRefresh}
              pending={
                command.unknown
                  ? 'unknown'
                  : command.saving
                    ? 'sending'
                    : undefined
              }
              jump={jump}
            />
            {closed && (
              <p className="po-notice">
                {shift.receipts.available
                  ? 'Смена закрыта. Исходные данные закрытия сохранены.'
                  : 'Смена закрыта. Исходный срез поступлений для этой смены недоступен.'}
              </p>
            )}
            {!closed &&
              !automatic &&
              (!shift.reconciliation.ready || !comparisonArticle?.name) && (
                <p className="po-notice">
                  Данных для однозначной сверки недостаточно. Закрытие
                  недоступно.
                </p>
              )}
            {closed && shift.reason && (
              <p>Причина расхождения: {shift.reason}</p>
            )}
            <form
              className="finance-shift-sections"
              id="fin-report"
              onSubmit={save}
              onKeyDown={(event) => {
                if (
                  event.key !== 'Enter' ||
                  event.nativeEvent.isComposing ||
                  !(event.target instanceof HTMLInputElement)
                )
                  return;
                event.preventDefault();
                const inputs = Array.from(
                  event.currentTarget.querySelectorAll<HTMLInputElement>(
                    'input:enabled',
                  ),
                );
                const next = inputs[inputs.indexOf(event.target) + 1];
                if (next) next.focus();
                else event.target.blur();
              }}
            >
              <FinanceForm
                shift={shift}
                fields={fields}
                disabled={disableInputs}
                tools={tools}
                setTools={setTools}
                jump={jump}
                change={change}
              />
              {editable &&
                automatic &&
                (reasonRequired || correctionReason) && (
                  <label className="fin-reason">
                    Причина исправления
                    <textarea
                      id="fin-reason"
                      maxLength={500}
                      disabled={disableInputs}
                      required={reasonRequired}
                      value={correctionReason}
                      onChange={(e) => setCorrectionReason(e.target.value)}
                    />
                    <small>При уменьшении показателя поясните изменение.</small>
                  </label>
                )}
            </form>
            {!closed && !canClose && (
              <p>Для закрытия смены нужно отдельное разрешение.</p>
            )}
            <div id="fin-journal" className="fin-fields">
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
                            {operation.kind === 'TOPUP' ? 'Доплата' : 'Депозит'}{' '}
                            · {formatMoney(operation.amountMinor)}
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

                {shift.receiptCorrections?.map((item) => (
                  <p key={item.id}>
                    Поправка · операция №{item.operationId} · {item.reason}
                  </p>
                ))}
              </section>
            </div>
            {automatic && (
              <div id="fin-history">
                {reports.length ? (
                  <InterimFinanceHistory rows={reports} />
                ) : (
                  <p className="po-notice">Промежуточных отчётов пока нет.</p>
                )}
              </div>
            )}
            {editable && (
              <footer className="fin-actions">
                {count ? (
                  <button
                    type="button"
                    className="fin-need"
                    onClick={() => {
                      setTools({ ...initialTools, open: true, missing: true });
                      jump('fin-fields');
                    }}
                  >
                    Проверьте поля · {count} · для нуля введите 0
                  </button>
                ) : reasonRequired && !correctionReason.trim() ? (
                  <button
                    type="button"
                    className="fin-need"
                    onClick={() => jump('fin-reason')}
                  >
                    Укажите причину уменьшения
                  </button>
                ) : (
                  <span>{notice}</span>
                )}
                <div>
                  <button
                    type="submit"
                    form="fin-report"
                    className="po-primary"
                    disabled={!valid || !canSend || blocked || mustRefresh}
                  >
                    <Send size={17} aria-hidden />
                    {command.saving
                      ? 'Сохраняем…'
                      : automatic
                        ? reports.length
                          ? 'Отправить новый отчёт'
                          : 'Отправить показатели'
                        : 'Сохранить отчёт'}
                  </button>
                  {canClose && (
                    <button
                      className="fin-close"
                      type="button"
                      aria-label="Перейти к закрытию"
                      disabled={!canReview}
                      onClick={openReview}
                    >
                      <Lock size={16} aria-hidden />
                      Закрытие
                    </button>
                  )}
                </div>
              </footer>
            )}
          </>
        ))}
    </>
  );
}
