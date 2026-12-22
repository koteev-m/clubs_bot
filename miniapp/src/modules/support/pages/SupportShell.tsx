import { useNoticeLeaveGuard } from '../../../shared/noticeNavigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  closeSupportTicket,
  getSupportTicket,
  isSupportRequestCanceled,
  listPermittedSupportClubs,
  listSupportTickets,
  replyToSupportTicket,
  resolveSupportTicket,
  SUPPORT_REPLY_MAX_LENGTH,
  SupportApiError,
  SupportClub,
  SupportDeliveryStatus,
  SupportStatusMutationResponse,
  SupportTicketMessage,
  SupportTicketStatus,
  SupportTicketSummary,
  SupportTicketThread,
  supportTicketStatuses,
  takeSupportTicketInWork,
} from '../api/support.api';

type RequestStatus = 'idle' | 'loading' | 'ready' | 'error';
type MutationAction = 'take' | 'reply' | 'resolve' | 'close';

const statusLabels: Record<SupportTicketStatus, string> = {
  new: 'Новое',
  opened: 'Открыто',
  in_progress: 'В работе',
  answered: 'Отвечено',
  resolved: 'Решено',
  closed: 'Закрыто',
};

const mutationFailureMessages: Record<MutationAction, string> = {
  take: 'Не удалось взять обращение в работу',
  reply: 'Не удалось сохранить ответ',
  resolve: 'Не удалось решить обращение',
  close: 'Не удалось закрыть обращение',
};

const deliveryFailedMessage = 'Ответ сохранён, но не доставлен';
const deliveryUnconfirmedMessage = 'Ответ сохранён, результат доставки не подтверждён';
const replyGenericFailureMessage = 'Не удалось подтвердить результат отправки. Данные обновляются.';

const topicLabels: Record<string, string> = {
  address: 'Адрес',
  dresscode: 'Дресс-код',
  booking: 'Бронирование',
  invite: 'Приглашения',
  lost_found: 'Потерянные вещи',
  complaint: 'Жалоба',
  other: 'Другое',
};

const senderLabels: Record<string, string> = {
  guest: 'Гость',
  agent: 'Поддержка',
  system: 'Система',
};

type DeliveryStatusPresentation = {
  label: string;
  className: string;
};

function deliveryStatusPresentation(
  status: SupportDeliveryStatus | null | undefined,
): DeliveryStatusPresentation {
  switch (status) {
    case 'delivered':
      return { label: 'Доставлено', className: 'bg-success-soft text-success' };
    case 'failed':
      return { label: 'Не доставлено', className: 'bg-danger-soft text-danger' };
    case 'unconfirmed':
      return {
        label: 'Результат доставки не подтверждён',
        className: 'bg-warning-soft text-warning',
      };
    case 'pending':
    case 'sending':
      return { label: 'Доставка выполняется', className: 'bg-info-soft text-info' };
    default:
      return {
        label: 'Статус доставки не зафиксирован',
        className: 'bg-tint text-ink',
      };
  }
}

function StaffReplyDeliveryBadge({ message }: { message: SupportTicketMessage }) {
  if (message.senderType !== 'agent') return null;
  const presentation = deliveryStatusPresentation(message.deliveryStatus);
  return (
    <span
      className={`mt-2 inline-flex rounded-full px-2 py-0.5 text-xs ${presentation.className}`}
      data-testid="support-delivery-status"
    >
      {presentation.label}
    </span>
  );
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('ru-RU');
}

function supportErrorMessage(scope: 'clubs' | 'tickets' | 'detail', error: SupportApiError): string {
  if (scope === 'detail' && error.status === 404) return 'Обращение не найдено';
  if (scope === 'clubs') return 'Не удалось загрузить доступные клубы';
  if (scope === 'tickets') return 'Не удалось загрузить обращения';
  return 'Не удалось загрузить обращение';
}

function removeSupportMode() {
  const url = new URL(window.location.href);
  url.searchParams.delete('mode');
  window.location.assign(url.toString());
}

/** Operational support surface. Server responses are the only source of authorization scope. */
export default function SupportShell({
  credential: initData, clubId, initialTicketId, noticeRead, onExit = removeSupportMode,
}: { credential?: string; clubId?: string; initialTicketId?: number; noticeRead?: object; onExit?: () => void } = {}) {
  const credential = useMemo(() => initData && clubId ? { initData, clubId } : initData, [initData, clubId]);
  const [clubs, setClubs] = useState<SupportClub[]>([]);
  const [clubsStatus, setClubsStatus] = useState<RequestStatus>('loading');
  const [clubsError, setClubsError] = useState<string | null>(null);
  const [clubsRefresh, setClubsRefresh] = useState(0);

  const [selectedClubId, setSelectedClubId] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<SupportTicketStatus | ''>('');
  const [tickets, setTickets] = useState<SupportTicketSummary[]>([]);
  const [ticketsStatus, setTicketsStatus] = useState<RequestStatus>('idle');
  const [ticketsError, setTicketsError] = useState<string | null>(null);
  const [ticketsRefresh, setTicketsRefresh] = useState(0);

  const [selectedTicketId, setSelectedTicketId] = useState<number | null>(initialTicketId ?? null);
  const [thread, setThread] = useState<SupportTicketThread | null>(null);
  const [threadStatus, setThreadStatus] = useState<RequestStatus>('idle');
  const [threadError, setThreadError] = useState<string | null>(null);
  const [threadRefresh, setThreadRefresh] = useState(0);
  const [ticketNotice, setTicketNotice] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [resolveConfirmationTicketId, setResolveConfirmationTicketId] = useState<number | null>(null);
  const [mutationAction, setMutationAction] = useState<MutationAction | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [mutationSuccess, setMutationSuccess] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const clubsRequestId = useRef(0);
  const ticketsRequestId = useRef(0);
  const threadRequestId = useRef(0);
  const mutationInFlight = useRef(false);
  useNoticeLeaveGuard(() => ({ pending: mutationInFlight.current || mutationAction !== null, dirty: Boolean(replyText.trim()) }));

  const clearThread = useCallback(() => {
    threadRequestId.current += 1;
    setSelectedTicketId(null);
    setThread(null);
    setThreadStatus('idle');
    setThreadError(null);
    setTicketNotice(null);
    setReplyText('');
    setResolveConfirmationTicketId(null);
    setMutationError(null);
    setMutationSuccess(null);
  }, []);

  const clearTicketsAndThread = useCallback(() => {
    ticketsRequestId.current += 1;
    setTickets([]);
    setTicketsStatus('idle');
    setTicketsError(null);
    clearThread();
  }, [clearThread]);

  const handleForbidden = useCallback(() => {
    clubsRequestId.current += 1;
    ticketsRequestId.current += 1;
    threadRequestId.current += 1;
    setClubs([]);
    setClubsStatus('idle');
    setClubsError(null);
    setSelectedClubId(null);
    setTickets([]);
    setTicketsStatus('idle');
    setTicketsError(null);
    setSelectedTicketId(null);
    setThread(null);
    setThreadStatus('idle');
    setThreadError(null);
    setTicketNotice(null);
    setReplyText('');
    setResolveConfirmationTicketId(null);
    setMutationAction(null);
    setMutationError(null);
    setMutationSuccess(null);
    mutationInFlight.current = false;
    setForbidden(true);
  }, []);

  useEffect(() => {
    if (forbidden) return;

    const controller = new AbortController();
    const requestId = ++clubsRequestId.current;
    setClubs([]);
    setClubsStatus('loading');
    setClubsError(null);

    listPermittedSupportClubs(controller.signal, ...(credential ? [credential] as const : []))
      .then((data) => {
        if (requestId !== clubsRequestId.current) return;
        setClubs(data);
        if (credential && data.length === 1) setSelectedClubId(data[0].id);
        setClubsStatus('ready');
      })
      .catch((error: SupportApiError) => {
        if (requestId !== clubsRequestId.current || isSupportRequestCanceled(error)) return;
        if (error.status === 403) {
          handleForbidden();
          return;
        }
        setClubsError(supportErrorMessage('clubs', error));
        setClubsStatus('error');
      });

    return () => controller.abort();
  }, [clubsRefresh, credential, forbidden, handleForbidden, noticeRead]);

  useEffect(() => {
    if (clubsStatus !== 'ready' || selectedClubId === null) return;
    if (clubs.some((club) => club.id === selectedClubId)) return;
    clearTicketsAndThread();
    setSelectedClubId(null);
  }, [clearTicketsAndThread, clubs, clubsStatus, selectedClubId]);

  useEffect(() => {
    if (forbidden || selectedClubId === null) return;

    const controller = new AbortController();
    const requestId = ++ticketsRequestId.current;
    setTickets([]);
    setTicketsStatus('loading');
    setTicketsError(null);

    listSupportTickets(
      {
        clubId: selectedClubId,
        ...(statusFilter ? { status: statusFilter } : {}),
      },
      controller.signal, ...(credential ? [credential] as const : []),
    )
      .then((data) => {
        if (requestId !== ticketsRequestId.current) return;
        setTickets(data);
        setTicketsStatus('ready');
      })
      .catch((error: SupportApiError) => {
        if (requestId !== ticketsRequestId.current || isSupportRequestCanceled(error)) return;
        if (error.status === 403) {
          handleForbidden();
          return;
        }
        setTicketsError(supportErrorMessage('tickets', error));
        setTicketsStatus('error');
      });

    return () => controller.abort();
  }, [credential, forbidden, handleForbidden, selectedClubId, statusFilter, ticketsRefresh]);

  useEffect(() => {
    if (forbidden || selectedTicketId === null) return;

    const controller = new AbortController();
    const requestId = ++threadRequestId.current;
    setThread(null);
    setThreadStatus('loading');
    setThreadError(null);

    getSupportTicket(selectedTicketId, controller.signal, ...(credential ? [credential] as const : []))
      .then((data) => {
        if (requestId !== threadRequestId.current) return;
        setThread(data);
        setThreadStatus('ready');
      })
      .catch((error: SupportApiError) => {
        if (requestId !== threadRequestId.current || isSupportRequestCanceled(error)) return;
        if (error.status === 403) {
          handleForbidden();
          return;
        }
        setThreadError(supportErrorMessage('detail', error));
        setThreadStatus('error');
      });

    return () => controller.abort();
  }, [credential, forbidden, handleForbidden, selectedTicketId, threadRefresh, noticeRead]);

  const handleSelectClub = useCallback(
    (clubId: number | null) => {
      clearTicketsAndThread();
      setSelectedClubId(clubId);
    },
    [clearTicketsAndThread],
  );

  const handleStatusFilter = useCallback(
    (status: SupportTicketStatus | '') => {
      clearTicketsAndThread();
      setStatusFilter(status);
    },
    [clearTicketsAndThread],
  );

  const handleOpenTicket = useCallback((ticketId: number) => {
    threadRequestId.current += 1;
    setThread(null);
    setThreadStatus('loading');
    setThreadError(null);
    setTicketNotice(null);
    setReplyText('');
    setResolveConfirmationTicketId(null);
    setMutationError(null);
    setMutationSuccess(null);
    setSelectedTicketId(ticketId);
    window.scrollTo(0, 0);
  }, []);

  const refreshSelectedTicketAndList = useCallback(() => {
    setTicketsRefresh((value) => value + 1);
    setThreadRefresh((value) => value + 1);
  }, []);

  const handleMutationForbidden = useCallback(() => {
    setClubs([]);
    setClubsStatus('loading');
    setReplyText('');
    setResolveConfirmationTicketId(null);
    setMutationAction(null);
    setMutationSuccess(null);
    setMutationError('Права доступа изменились. Доступные действия обновляются.');
    mutationInFlight.current = false;
    setClubsRefresh((value) => value + 1);
  }, []);

  const handleMutationNotFound = useCallback(() => {
    threadRequestId.current += 1;
    setSelectedTicketId(null);
    setThread(null);
    setThreadStatus('idle');
    setThreadError(null);
    setReplyText('');
    setResolveConfirmationTicketId(null);
    setMutationAction(null);
    setMutationError(null);
    setMutationSuccess(null);
    mutationInFlight.current = false;
    setTicketNotice('Обращение не найдено');
    setTicketsRefresh((value) => value + 1);
  }, []);

  const handleMutationFailure = useCallback(
    (action: MutationAction, error: unknown) => {
      if (isSupportRequestCanceled(error)) return;
      const apiError = error instanceof SupportApiError ? error : null;
      if (apiError?.status === 403) {
        handleMutationForbidden();
        return;
      }
      if (apiError?.status === 404) {
        handleMutationNotFound();
        return;
      }
      if (apiError?.status === 409) {
        setResolveConfirmationTicketId(null);
        setMutationSuccess(null);
        setMutationError('Состояние обращения изменилось. Данные обновляются.');
        refreshSelectedTicketAndList();
        return;
      }
      if (action === 'reply') {
        setMutationSuccess(null);
        if (apiError?.status === 502 && apiError.code === 'support_delivery_failed') {
          setReplyText('');
          setMutationError(deliveryFailedMessage);
          refreshSelectedTicketAndList();
          return;
        }
        if (apiError?.status === 502 && apiError.code === 'support_delivery_unconfirmed') {
          setReplyText('');
          setMutationError(deliveryUnconfirmedMessage);
          refreshSelectedTicketAndList();
          return;
        }
        setMutationError(replyGenericFailureMessage);
        refreshSelectedTicketAndList();
        return;
      }
      setMutationSuccess(null);
      setMutationError(mutationFailureMessages[action]);
    },
    [handleMutationForbidden, handleMutationNotFound, refreshSelectedTicketAndList],
  );

  const selectedTicketClub = thread
    ? clubs.find((club) => club.id === thread.ticket.clubId)
    : undefined;
  const canTakeInWork =
    thread?.ticket.status === 'new' && selectedTicketClub?.canTakeInWork === true;
  const canReply =
    (thread?.ticket.status === 'new' || thread?.ticket.status === 'in_progress') &&
    selectedTicketClub?.canReply === true;
  const canResolve =
    thread?.ticket.status === 'in_progress' && selectedTicketClub?.canManageStatus === true;
  const canClose =
    thread?.ticket.status === 'resolved' && selectedTicketClub?.canManageStatus === true;
  const resolveConfirmationOpen =
    thread !== null && resolveConfirmationTicketId === thread.ticket.id;
  const trimmedReplyText = replyText.trim();
  const isReplyValid =
    trimmedReplyText.length > 0 && trimmedReplyText.length <= SUPPORT_REPLY_MAX_LENGTH;

  const applyStatusMutation = useCallback((updatedTicket: SupportStatusMutationResponse) => {
    setThread((current) => {
      if (!current || current.ticket.id !== updatedTicket.id) return current;
      return {
        ...current,
        ticket: {
          ...current.ticket,
          status: updatedTicket.status,
          updatedAt: updatedTicket.updatedAt,
        },
      };
    });
  }, []);

  const handleTakeInWork = useCallback(async () => {
    if (mutationInFlight.current || !thread || !canTakeInWork) return;
    mutationInFlight.current = true;
    setMutationAction('take');
    setMutationError(null);
    setMutationSuccess(null);
    try {
      await (credential
        ? takeSupportTicketInWork(thread.ticket.id, undefined, credential)
        : takeSupportTicketInWork(thread.ticket.id));
      setMutationSuccess('Обращение взято в работу');
      refreshSelectedTicketAndList();
    } catch (error) {
      handleMutationFailure('take', error);
    } finally {
      mutationInFlight.current = false;
      setMutationAction(null);
    }
  }, [canTakeInWork, credential, handleMutationFailure, refreshSelectedTicketAndList, thread]);

  const handleReply = useCallback(async () => {
    if (mutationInFlight.current || !thread || !canReply || !isReplyValid) return;
    mutationInFlight.current = true;
    setMutationAction('reply');
    setMutationError(null);
    setMutationSuccess(null);
    try {
      const result = await (credential
        ? replyToSupportTicket(thread.ticket.id, trimmedReplyText, undefined, credential)
        : replyToSupportTicket(thread.ticket.id, trimmedReplyText));
      if (result.deliveryStatus !== 'delivered') {
        setMutationError(replyGenericFailureMessage);
        refreshSelectedTicketAndList();
        return;
      }
      setReplyText('');
      setMutationSuccess('Ответ доставлен');
      refreshSelectedTicketAndList();
    } catch (error) {
      handleMutationFailure('reply', error);
    } finally {
      mutationInFlight.current = false;
      setMutationAction(null);
    }
  }, [canReply, credential, handleMutationFailure, isReplyValid, refreshSelectedTicketAndList, thread, trimmedReplyText]);

  const handleShowResolveConfirmation = useCallback(() => {
    if (mutationInFlight.current || !thread || !canResolve) return;
    setMutationError(null);
    setMutationSuccess(null);
    setResolveConfirmationTicketId(thread.ticket.id);
  }, [canResolve, thread]);

  const handleResolve = useCallback(async () => {
    if (
      mutationInFlight.current ||
      !thread ||
      !canResolve ||
      resolveConfirmationTicketId !== thread.ticket.id
    ) {
      return;
    }
    mutationInFlight.current = true;
    setMutationAction('resolve');
    setMutationError(null);
    setMutationSuccess(null);
    try {
      const updatedTicket = await (credential
        ? resolveSupportTicket(thread.ticket.id, undefined, credential)
        : resolveSupportTicket(thread.ticket.id));
      setResolveConfirmationTicketId(null);
      applyStatusMutation(updatedTicket);
      setMutationSuccess('Обращение решено.');
      refreshSelectedTicketAndList();
    } catch (error) {
      handleMutationFailure('resolve', error);
    } finally {
      mutationInFlight.current = false;
      setMutationAction(null);
    }
  }, [
    applyStatusMutation,
    canResolve,
    credential,
    handleMutationFailure,
    refreshSelectedTicketAndList,
    resolveConfirmationTicketId,
    thread,
  ]);

  const handleClose = useCallback(async () => {
    if (mutationInFlight.current || !thread || !canClose) return;
    mutationInFlight.current = true;
    setMutationAction('close');
    setMutationError(null);
    setMutationSuccess(null);
    try {
      const updatedTicket = await (credential
        ? closeSupportTicket(thread.ticket.id, undefined, credential)
        : closeSupportTicket(thread.ticket.id));
      applyStatusMutation(updatedTicket);
      setMutationSuccess('Обращение закрыто.');
      refreshSelectedTicketAndList();
    } catch (error) {
      handleMutationFailure('close', error);
    } finally {
      mutationInFlight.current = false;
      setMutationAction(null);
    }
  }, [applyStatusMutation, canClose, credential, handleMutationFailure, refreshSelectedTicketAndList, thread]);

  if (forbidden) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 text-center">
        <h1 className="text-lg font-semibold text-ink">Нет доступа к поддержке</h1>
        <p className="mt-2 text-sm text-muted">Проверьте назначенные права доступа.</p>
        <button
          type="button"
          className="mt-4 rounded bg-accent px-4 py-2 text-sm font-medium text-on-accent"
          onClick={onExit}
        >
          {credential ? 'К рабочей ночи' : 'Вернуться'}
        </button>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-canvas pb-8">
      <header className="sticky top-0 z-10 bg-surface px-4 py-3 shadow-sm">
        <div className="flex items-center justify-between">
          <h1 className="text-base font-semibold text-ink">Поддержка</h1>
          <button type="button" className="text-sm text-accent" onClick={onExit}>
            {credential ? 'К рабочей ночи' : 'Выйти'}
          </button>
        </div>
      </header>

      <main className="space-y-4 px-4 py-4">
        <section className="rounded-lg bg-surface p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">Доступный клуб</h2>
            {clubsStatus === 'error' && (
              <button type="button" className="text-sm text-accent" onClick={() => setClubsRefresh((value) => value + 1)}>
                Повторить
              </button>
            )}
          </div>
          {clubsStatus === 'loading' && <p className="mt-3 text-sm text-muted">Загрузка клубов...</p>}
          {clubsStatus === 'error' && <p className="mt-3 text-sm text-danger">{clubsError}</p>}
          {clubsStatus === 'ready' && clubs.length === 0 && (
            <p className="mt-3 text-sm text-muted">Нет клубов с доступом к поддержке.</p>
          )}
          {clubsStatus === 'ready' && clubs.length > 0 && (
            <label className="mt-3 block text-sm text-muted" htmlFor="support-club">
              Клуб
              <select
                id="support-club"
                className="mt-1 w-full rounded border border-divider px-3 py-2 text-sm text-ink"
                value={selectedClubId ?? ''}
                onChange={(event) => handleSelectClub(event.target.value ? Number(event.target.value) : null)}
              >
                <option value="">Выберите клуб</option>
                {clubs.map((club) => (
                  <option key={club.id} value={club.id}>
                    {club.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </section>

        {selectedClubId !== null && selectedTicketId === null && (
          <section className="rounded-lg bg-surface p-4 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-ink">Обращения</h2>
              <button
                type="button"
                className="text-sm text-accent disabled:opacity-50"
                disabled={ticketsStatus === 'loading'}
                onClick={() => setTicketsRefresh((value) => value + 1)}
              >
                Обновить
              </button>
            </div>
            {ticketNotice && (
              <p className="mt-3 text-sm text-danger" role="status">
                {ticketNotice}
              </p>
            )}
            <label className="mt-3 block text-sm text-muted" htmlFor="support-status">
              Статус
              <select
                id="support-status"
                className="mt-1 w-full rounded border border-divider px-3 py-2 text-sm text-ink"
                value={statusFilter}
                onChange={(event) => handleStatusFilter(event.target.value as SupportTicketStatus | '')}
              >
                <option value="">Все статусы</option>
                {supportTicketStatuses.map((status) => (
                  <option key={status} value={status}>
                    {statusLabels[status]}
                  </option>
                ))}
              </select>
            </label>

            {ticketsStatus === 'loading' && <p className="mt-4 text-sm text-muted">Загрузка обращений...</p>}
            {ticketsStatus === 'error' && <p className="mt-4 text-sm text-danger">{ticketsError}</p>}
            {ticketsStatus === 'ready' && tickets.length === 0 && (
              <p className="mt-4 text-sm text-muted">Обращений нет.</p>
            )}
            {ticketsStatus === 'ready' && tickets.length > 0 && (
              <div className="mt-4 space-y-3">
                {tickets.map((ticket) => (
                  <button
                    key={ticket.id}
                    type="button"
                    className="block w-full rounded border border-divider p-3 text-left"
                    aria-label={`Открыть обращение #${ticket.id}`}
                    onClick={() => handleOpenTicket(ticket.id)}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-ink">
                          #{ticket.id} · {topicLabels[ticket.topic] ?? ticket.topic}
                        </p>
                        <p className="mt-1 text-xs text-muted">{formatDate(ticket.updatedAt)}</p>
                      </div>
                      <span className="rounded-full bg-tint px-2 py-0.5 text-xs text-ink">
                        {statusLabels[ticket.status] ?? ticket.status}
                      </span>
                    </div>
                    <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-sm text-muted">
                      {ticket.lastMessagePreview || 'Нет сообщений'}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {selectedTicketId !== null && (
          <section className="rounded-lg bg-surface p-4 shadow-sm">
            <button
              type="button"
              className="text-sm text-accent disabled:opacity-50"
              disabled={mutationAction !== null}
              onClick={clearThread}
            >
              ← К обращениям
            </button>

            {mutationSuccess && (
              <p className="mt-4 text-sm text-success" role="status">
                {mutationSuccess}
              </p>
            )}
            {mutationError && (
              <p className="mt-4 text-sm text-danger" role="alert">
                {mutationError}
              </p>
            )}

            {threadStatus === 'loading' && <p className="mt-4 text-sm text-muted">Загрузка обращения...</p>}
            {threadStatus === 'error' && (
              <div className="mt-4 space-y-2">
                <p className="text-sm text-danger">{threadError}</p>
                <button
                  type="button"
                  className="text-sm text-accent"
                  onClick={() => setThreadRefresh((value) => value + 1)}
                >
                  Повторить
                </button>
              </div>
            )}
            {threadStatus === 'ready' && thread && (
              <div className="mt-4">
                <div className="border-b border-divider pb-4">
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="text-base font-semibold text-ink">
                      #{thread.ticket.id} · {topicLabels[thread.ticket.topic] ?? thread.ticket.topic}
                    </h2>
                    <span className="rounded-full bg-tint px-2 py-0.5 text-xs text-ink">
                      {statusLabels[thread.ticket.status] ?? thread.ticket.status}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-muted">Создано: {formatDate(thread.ticket.createdAt)}</p>
                  <p className="mt-1 text-xs text-muted">Обновлено: {formatDate(thread.ticket.updatedAt)}</p>
                </div>

                {(canTakeInWork || canReply || canResolve || canClose) && (
                  <div className="mt-4 space-y-4 border-b border-divider pb-4">
                    {canTakeInWork && (
                      <button
                        type="button"
                        className="w-full rounded bg-accent px-4 py-2 text-sm font-medium text-on-accent disabled:opacity-50"
                        disabled={mutationAction !== null}
                        onClick={() => void handleTakeInWork()}
                      >
                        {mutationAction === 'take' ? 'Сохранение...' : 'Взять в работу'}
                      </button>
                    )}
                    {canReply && (
                      <form
                        className="space-y-2"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void handleReply();
                        }}
                      >
                        <label className="block text-sm text-muted" htmlFor="support-reply">
                          Ответ
                          <textarea
                            id="support-reply"
                            className="mt-1 w-full rounded border border-divider px-3 py-2 text-sm text-ink"
                            rows={4}
                            maxLength={SUPPORT_REPLY_MAX_LENGTH}
                            value={replyText}
                            disabled={mutationAction !== null}
                            onChange={(event) => {
                              setReplyText(event.target.value);
                              setMutationError(null);
                              setMutationSuccess(null);
                            }}
                          />
                        </label>
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-xs text-muted">
                            {replyText.length}/{SUPPORT_REPLY_MAX_LENGTH}
                          </span>
                          <button
                            type="submit"
                            className="rounded bg-accent px-4 py-2 text-sm font-medium text-on-accent disabled:opacity-50"
                            disabled={!isReplyValid || mutationAction !== null}
                          >
                            {mutationAction === 'reply' ? 'Сохранение...' : 'Сохранить ответ'}
                          </button>
                        </div>
                      </form>
                    )}
                    {canResolve && !resolveConfirmationOpen && (
                      <button
                        type="button"
                        className="w-full rounded bg-accent px-4 py-2 text-sm font-medium text-on-accent disabled:opacity-50"
                        disabled={mutationAction !== null}
                        onClick={handleShowResolveConfirmation}
                      >
                        Решить обращение
                      </button>
                    )}
                    {canResolve && resolveConfirmationOpen && (
                      <div
                        className="space-y-3 rounded border border-divider p-3"
                        role="group"
                        aria-label="Подтверждение решения обращения"
                      >
                        <p className="text-sm text-ink">Подтвердите, что обращение решено.</p>
                        <div className="flex items-center justify-end gap-3">
                          <button
                            type="button"
                            className="rounded px-4 py-2 text-sm font-medium text-ink disabled:opacity-50"
                            disabled={mutationAction !== null}
                            onClick={() => setResolveConfirmationTicketId(null)}
                          >
                            Отмена
                          </button>
                          <button
                            type="button"
                            className="rounded bg-accent px-4 py-2 text-sm font-medium text-on-accent disabled:opacity-50"
                            disabled={mutationAction !== null}
                            onClick={() => void handleResolve()}
                          >
                            {mutationAction === 'resolve' ? 'Сохранение...' : 'Подтвердить'}
                          </button>
                        </div>
                      </div>
                    )}
                    {canClose && (
                      <button
                        type="button"
                        className="w-full rounded bg-accent px-4 py-2 text-sm font-medium text-on-accent disabled:opacity-50"
                        disabled={mutationAction !== null}
                        onClick={() => void handleClose()}
                      >
                        {mutationAction === 'close' ? 'Сохранение...' : 'Закрыть обращение'}
                      </button>
                    )}
                  </div>
                )}

                <div className="mt-4 space-y-3" aria-label="Переписка">
                  {thread.messages.length === 0 && <p className="text-sm text-muted">Сообщений нет.</p>}
                  {thread.messages.map((message) => (
                    <article key={message.id} className="rounded border border-divider p-3" data-testid="support-message">
                      <div className="flex items-center justify-between gap-3 text-xs text-muted">
                        <span>{senderLabels[message.senderType] ?? message.senderType}</span>
                        <time dateTime={message.createdAt}>{formatDate(message.createdAt)}</time>
                      </div>
                      <p className="mt-2 whitespace-pre-wrap break-words text-sm text-ink">{message.text}</p>
                      <StaffReplyDeliveryBadge message={message} />
                      {message.attachments && (
                        <div className="mt-2 break-words text-xs text-muted">
                          <span className="font-medium">Вложения: </span>
                          <span>{message.attachments}</span>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
