import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { watchCounterSession } from './counterSession';
import { errorCode, errorStatus } from '../../guest-cabinet/guest-api';
import { inIssueQueue, type Api, type Command, type Outcome, type Scope, type Ticket } from './model';

// Acknowledgement times belong to the local read. Club time stays on the server.
export const ISSUE_POLL_MS = 6000;
export const readMoment = () => ({
  wall: Date.now(),
  ticks: performance.now(),
});
export type ReadMoment = ReturnType<typeof readMoment>;

export function remainingApproval(checked: ReadMoment | undefined, serverTime: string, deadline?: string) {
  if (!checked || !deadline) return 0;
  const age = Math.max(Date.now() - checked.wall, performance.now() - checked.ticks);
  const horizon = Date.parse(deadline) - Date.parse(serverTime);
  // Two polling intervals without a fresh read suppress the instruction.
  // The server's own deadline can only shorten that interval.
  if (Date.now() < checked.wall || !Number.isFinite(horizon)) return 0;
  return Math.max(0, Math.min(ISSUE_POLL_MS * 2, horizon) - age);
}

const problems: Record<string, string> = {
  reward_quantity: 'Для предмета обязателен тираж.',
  reward_unfunded: 'Тираж меньше обязательств. Сохраните все обещанные единицы.',
  reward_alternative: 'Нужна обеспеченная альтернатива без лимита.',
  reward_future: 'Выберите будущую рабочую ночь и действующую программу.',
  reward_visit: 'Для всех визитов ступени нужен подтверждённый личный вход.',
  reward_bound: 'У этой ступени уже есть награда. Выберите другую ступень или новую редакцию задания.',
  reward_goal: 'Проверьте задание, ступень и повторяемость.',
  reward_superseded: 'У задания есть более новая редакция. Обновите выбор.',
  reward_image: 'Изображения больше нет в опубликованной витрине клуба.',
  reward_no_handler: 'Назначьте исполнителя с правом выдачи наград.',
  reward_immutable: 'Изменить основание можно только в новой редакции.',
  reward_empty: 'Последний экземпляр уже занят. Выберите другой вариант или решите позже.',
  reward_reviewer: 'Сверку проводит другой уполномоченный управляющий.',
  reward_unavailable: 'Не удалось подтвердить выдачу. Проверьте текущее состояние.',
  reward_pickup: 'В срок права выдача не откроется. Увеличьте срок или добавьте дни получения.',
  reward_hours: 'Проверьте часы получения и срок резерва.',
  version_conflict: 'Состояние изменилось. Сверьте данные перед новым действием.',
  validation_error: 'Проверьте заполнение и допустимые значения полей.',
};
export const denied = (e: unknown) => [401, 403, 404].includes(errorStatus(e) ?? 0);
const noAccess = 'Нет доступа к наградам в этом клубе. Вернитесь в кабинет.';
export function rewardError(e: unknown) {
  if (denied(e)) return noAccess;
  return (
    problems[errorCode(e) ?? ''] ??
    'Нет подтверждения сервера. Проверьте результат перед следующим действием.'
  );
}

function afterMissingReply(command: Command, fresh: Scope) {
  const cases: Ticket[] = 'cases' in fresh && Array.isArray(fresh.cases) ? fresh.cases : [];
  const ticket = cases.find((item) => item.right.id === command.id);
  if (command.action !== 'begin') {
    // A receipt, pending review or recovered handoff has its own current instructions.
    if (ticket && (command.action === 'finish' || command.action === 'uncertain')) return '';
    return 'Ответ на действие не получен. Данные обновлены. Сверьте результат перед следующим шагом.';
  }
  const warning = 'Ответ не получен. Данные обновлены. Ничего не передавайте.';
  if (ticket?.right.receipt) return warning + ' Сверьте квитанцию.';
  if (ticket && inIssueQueue(ticket)) return warning + ' Откройте дело в разделе «Начаты ранее».';
  return warning + ' Разрешение не подтверждено. Проверьте код заново.';
}

// One active request for this signed scope. A late reply may never replace a
// newer case. Only a deliberate repeat can send an unconfirmed command again.
export function useRewards<T extends Scope>(request: Api, url: string, disarm?: () => void) {
  const paused = useRef(false);
  const watching = useRef(false);
  const checking = useRef(false);
  const [snapshot, put] = useState<{
    data: T;
    api: Api;
    url: string;
    checked: ReadMoment;
  }>();
  const [notice, say] = useState<string | Pick<Command, 'id' | 'action'> | null>('');
  const [pending, wait] = useState(false);
  const active = useRef<AbortController>();
  const reading = useRef<AbortController>();
  const lock = useRef(false);
  const repeat = useRef<{ key: string; body: string }>();
  const data = snapshot?.api === request && snapshot.url === url ? snapshot.data : undefined;
  const message =
    notice === null
      ? noAccess
      : typeof notice === 'string'
        ? notice
        : data
          ? afterMissingReply(notice, data)
          : '';
  const fetchCurrent = useCallback(
    async (c: AbortController, checked = readMoment()) => {
      try {
        const latest = await request<T>(url, { signal: c.signal });
        if (c.signal.aborted) return false;
        put({ data: latest, api: request, url, checked });
        if (checking.current) say('');
        checking.current = false;
        return latest;
      } catch (e) {
        if (c.signal.aborted) return;
        put(undefined);
        say(
          denied(e)
            ? null
            : checking.current || watching.current
              ? 'Не удалось сверить данные. Пока не передавайте награду. Если подарок у вас, оставьте его на стойке. Восстановите связь и проверьте результат.'
              : 'Не удалось сверить данные. Восстановите связь и проверьте результат.',
        );
      }
    },
    [request, url],
  );
  const read = useCallback(
    async (keepNote = false) => {
      if (lock.current || document.hidden || paused.current) return;
      // Do not cancel a live read on each background tick. Even a seven-second
      // GET must finish or time out before another automatic read starts.
      if (keepNote && reading.current && !reading.current.signal.aborted) return;
      active.current?.abort();
      const c = new AbortController();
      active.current = c;
      reading.current = c;
      if (!keepNote) {
        if (watching.current) {
          checking.current = true;
          put(undefined);
        }
        say(checking.current ? 'Пока не передавайте награду. Сверяем состояние…' : '');
      }
      try {
        await fetchCurrent(c);
      } finally {
        if (reading.current === c) reading.current = undefined;
      }
    },
    [fetchCurrent],
  );
  useLayoutEffect(() => {
    const reset = () => {
      if (watching.current) return;
      active.current?.abort();
      lock.current = false;
      wait(false);
      put(undefined);
      if (!document.hidden && !paused.current) void read();
    };
    reset();
    document.addEventListener('visibilitychange', reset);
    window.addEventListener('pageshow', reset);
    return () => {
      active.current?.abort();
      lock.current = false;
      repeat.current = undefined;
      document.removeEventListener('visibilitychange', reset);
      window.removeEventListener('pageshow', reset);
    };
  }, [read]);
  useLayoutEffect(() => {
    if (!disarm) return;
    watching.current = true;
    const remove = watchCounterSession((away, offline) => {
      // Discard even a half-completed POST/GET pair. A fresh GET may restore
      // the case but must never revive the permission returned by begin.
      paused.current = away;
      active.current?.abort();
      lock.current = false;
      wait(false);
      checking.current = true;
      disarm();
      put(undefined);
      if (away) say('Пока не передавайте награду. После возврата проверьте состояние.');
      else if (offline)
        say(
          'Пока не передавайте награду. Если подарок у вас, оставьте его на стойке. Восстановите связь и проверьте результат.',
        );
      else void read();
    });
    return () => {
      remove();
      watching.current = false;
      paused.current = false;
      checking.current = false;
    };
  }, [disarm, read]);
  async function send<R = Outcome>(body: Command, refresh = true): Promise<R | undefined> {
    if (document.hidden || paused.current || lock.current || !data) return;
    lock.current = true;
    wait(true);
    say('');
    active.current?.abort();
    const c = new AbortController();
    active.current = c;
    const requested = body.action === 'begin' ? readMoment() : undefined;
    const temporary = body.action === 'present' || body.action === 'inspect';
    // Never retain either presentation secret. Only a short-lived review handle
    // may be needed for an uncertain transfer start.
    const signature = temporary ? '' : JSON.stringify(body);
    if (!temporary && repeat.current?.body !== signature)
      repeat.current = { key: crypto.randomUUID(), body: signature };
    let outcome: R | undefined;
    let reload = false;
    let uncertain = false;
    try {
      outcome = await request<R>(url, {
        method: 'POST',
        data: {
          ...body,
          requestId: temporary ? undefined : repeat.current?.key,
        },
        signal: c.signal,
      });
      if (c.signal.aborted) return;
      repeat.current = undefined;
      reload = refresh;
    } catch (e) {
      if (c.signal.aborted) return;
      say(denied(e) ? null : rewardError(e));
      if (denied(e)) put(undefined);
      else reload = true;
      uncertain = (errorStatus(e) ?? 500) >= 500;
      if (!uncertain) repeat.current = undefined;
    } finally {
      // Keep the command and its follow-up read in a single cancellable scope.
      // A visibility, account or club change invalidates both responses.
      if (reload && !c.signal.aborted) {
        const synced = await fetchCurrent(c, requested);
        if (!synced && body.action === 'begin') outcome = undefined;
        if (synced && uncertain && !c.signal.aborted && active.current === c) {
          say({ action: body.action, id: body.id });
        }
      }
      if (!c.signal.aborted && active.current === c) {
        lock.current = false;
        wait(false);
      }
    }
    return c.signal.aborted || active.current !== c ? undefined : outcome;
  }
  return {
    data,
    checked: data ? snapshot?.checked : undefined,
    accessDenied: notice === null,
    pending,
    message,
    say,
    read,
    send,
  };
}
export type Channel<T extends Scope> = ReturnType<typeof useRewards<T>>;
