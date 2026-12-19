export class OnboardingError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly businessDate?: string,
  ) {
    super('Onboarding request failed');
  }
}

export type ClientAuthorityFailure = {
  credential: string;
  error: OnboardingError;
};

export function isFinancialReportDenial(error: unknown, path: string) {
  return (
    error instanceof OnboardingError &&
    [403, 404].includes(error.status) &&
    /^\/api\/client\/clubs\/[1-9][0-9]*\/operations\/financial-reports(?:\/[1-9][0-9]*)?$/.test(path)
  );
}

let recentInteraction = 0;
let workingCredential: string | undefined;
const clientSessions = new Map<string, () => boolean>();

export function bindClientSession(credential: string, isCurrent: () => boolean) {
  clientSessions.set(credential, isCurrent);
  return () => {
    if (clientSessions.get(credential) === isCurrent) clientSessions.delete(credential);
  };
}

export function assertClientSession(credential: string) {
  if (clientSessions.get(credential)?.() === false) throw new OnboardingError(0, 'session_restoring');
}

export function recoverableClientRead(error: unknown) {
  return error instanceof OnboardingError &&
    (error.status >= 500 || (error.status === 0 && error.code !== 'request_aborted'));
}

export function repeatableClientRead(path: string, hasBody: boolean) {
  // These POST routes only read reports, search records.
  return !hasBody || /^\/api\/guest-cabinet-invitations\/staff\/clubs\/[1-9][0-9]*\/search(?:\?scope=promoter)?$/.test(path) ||
    /^\/api\/client\/clubs\/[1-9][0-9]*\/promoter\/analytics$/.test(path) ||
    /^\/api\/guest-cabinet-invitations\/staff\/clubs\/[1-9][0-9]*\/entrance\/search$/.test(path) ||
    /^\/api\/client\/clubs\/[1-9][0-9]*\/operations\/(reports|financial-reports)$/.test(path);
}

export async function readClientRequest<T>(
  credential: string,
  path: string,
  signal: AbortSignal,
  isCurrent = () => !signal.aborted,
  body?: object,
  onRetry?: (error: unknown) => void,
): Promise<T> {
  const read = () => onboardingRequest<T>(credential, path, { signal, isCurrent, body, timeoutMs: 8_000 });
  return repeatableClientRead(path, body !== undefined) ? retryClientRead(read, signal, isCurrent, onRetry) : read();
}

export async function retryClientRead<T>(
  read: () => Promise<T>,
  signal: AbortSignal,
  isCurrent = () => !signal.aborted,
  onRetry?: (error: unknown) => void,
): Promise<T> {
  const waits = [400, 1_200];
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted || !isCurrent()) throw new OnboardingError(0, 'request_aborted');
    try {
      return await read();
    } catch (error) {
      const wait = waits[attempt];
      if (wait === undefined || signal.aborted || !isCurrent() ||
          navigator.onLine === false || !recoverableClientRead(error) ||
          (error instanceof OnboardingError && error.code === 'session_restoring')) throw error;
      onRetry?.(error);
      await new Promise<void>((resolve) => {
        const done = () => {
          window.clearTimeout(timer);
          signal.removeEventListener('abort', done);
          resolve();
        };
        const timer = window.setTimeout(done, wait);
        signal.addEventListener('abort', done, { once: true });
      });
    }
  }
}
// Pause both activity signals, including keyboard events targeting the document
// and input during lazy loading. Returning to work is still subject to expiry.
let guestVisits = 0;
export function pauseWorkingActivity() {
  guestVisits++;
  recentInteraction = 0;
  return () => { guestVisits--; };
}

function workingInteraction(event: Event) {
  return guestVisits === 0 && event.isTrusted;
}
if (typeof window !== 'undefined') {
  const remember = (event: Event) => { if (workingInteraction(event)) recentInteraction = Date.now(); };
  window.addEventListener('pointerdown', remember, { passive: true, capture: true });
  window.addEventListener('keydown', remember, { capture: true });
}

export function trackWorkingActivity(credential: string) {
  let last = 0;
  const touch = (event: Event) => {
    if (!workingInteraction(event) || document.visibilityState === 'hidden' || workingCredential !== credential ||
      Date.now() - last < 60_000) return;
    last = Date.now();
    void onboardingRequest<void>(credential, '/api/client/work-session', { method: 'POST' }).catch(() => undefined);
  };
  window.addEventListener('pointerdown', touch, true);
  window.addEventListener('keydown', touch, true);
  return () => {
    window.removeEventListener('pointerdown', touch, true);
    window.removeEventListener('keydown', touch, true);
    if (workingCredential === credential) workingCredential = undefined;
  };
}

export async function endWorkingSession(credential: string) {
  await onboardingRequest<void>(credential, '/api/client/work-session', { method: 'DELETE' });
  workingCredential = undefined;
  window.dispatchEvent(new CustomEvent<ClientAuthorityFailure>('client-authority-lost', {
    detail: { credential, error: new OnboardingError(401, 'work_session_ended') },
  }));
}

/** Credentials and mutation keys are kept in memory; each request binds its own identity. */
export async function onboardingRequest<T>(
  credential: string,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    signal?: AbortSignal;
    key?: string;
    isCurrent?: () => boolean;
    responseType?: 'blob';
    redirect?: RequestRedirect;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  if (!credential) throw new OnboardingError(401, 'unauthorized');
  assertClientSession(credential);
  const controller = new AbortController();
  const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
  const abort = () => controller.abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  if (options.signal?.aborted) controller.abort();
  const timeout = window.setTimeout(abort, options.timeoutMs ?? 15_000);
  let response: Response;
  try {
    const multipart = options.body instanceof FormData ? options.body : undefined;
    response = await fetch(path, {
      method,
      cache: 'no-store',
      credentials: 'same-origin',
      referrerPolicy: 'no-referrer',
      ...(multipart ? { redirect: 'error' } : { redirect: options.redirect }),
      headers: {
        'X-Telegram-Init-Data': credential,
        ...(guestVisits === 0 && (path.startsWith('/api/client/') || path.startsWith('/api/guest-cabinet-invitations/staff/clubs/')) && Date.now() - recentInteraction < 10_000
          ? { 'X-Club-Work-Activity': '1' } : {}),
        ...(options.body !== undefined && !multipart
          ? { 'Content-Type': 'application/json' }
          : {}),
        ...(options.key ? { 'Idempotency-Key': options.key } : {}),
      },
      body: multipart ?? JSON.stringify(options.body),
      signal: controller.signal,
    });
    if (response.headers?.get('X-Club-Work-Session') === 'active' &&
        !controller.signal.aborted && (options.isCurrent?.() ?? true)) workingCredential = credential;
    if (!response.ok) {
      const data: unknown = await response.json().catch(() => null);
      const code =
        data &&
        typeof data === 'object' &&
        'code' in data &&
        typeof data.code === 'string'
          ? data.code
          : 'request_failed';
      const details =
        data && typeof data === 'object' && 'details' in data
          ? data.details
          : null;
      const date =
        details && typeof details === 'object' && 'businessDate' in details
          ? details.businessDate
          : null;
      const failure = new OnboardingError(
        response.status,
        code,
        typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
          ? date
          : undefined,
      );
      if (response.status === 401 && code !== 'manager_step_up_required' && workingCredential === credential)
        workingCredential = undefined;
      if (
        code !== 'manager_step_up_required' &&
        !controller.signal.aborted &&
        (options.isCurrent?.() ?? true) &&
        (response.status === 401 || (response.status === 403 && path === '/api/client/context')) &&
        (path.startsWith('/api/client/') ||
          /^\/api\/guest-cabinet-invitations\/staff\/clubs\/[1-9][0-9]*\/entrance(?:\/|$)/.test(path))
      )
        window.dispatchEvent(
          new CustomEvent<ClientAuthorityFailure>('client-authority-lost', { detail: { credential, error: failure } }),
        );
      throw failure;
    }
    if (response.status === 204) return undefined as T;
    return (await (options.responseType === 'blob' ? response.blob() : response.json())) as T;
  } catch (error) {
    if (error instanceof OnboardingError) throw error;
    if (method === 'GET' || (method === 'POST' && options.key === undefined && repeatableClientRead(path, true))) {
      throw new OnboardingError(0, options.signal?.aborted
        ? 'request_aborted' : controller.signal.aborted ? 'read_timeout' : 'network_unavailable');
    }
    throw new OnboardingError(0, 'unknown_outcome');
  } finally {
    window.clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abort);
  }
}

export function errorMessage(error: unknown): string {
  if (!(error instanceof OnboardingError))
    return 'Не удалось загрузить данные. Повторите попытку.';
  if (error.code === 'manager_step_up_required')
    return 'Для изменения полномочий заново откройте мини-приложение из Telegram.';
  if (error.status === 401)
    return 'Нужна свежая авторизация. Откройте мини-приложение заново из Telegram.';
  if (error.code === 'read_timeout')
    return 'Сервер отвечает дольше обычного. Повторите загрузку.';
  if (error.code === 'session_restoring')
    return 'Ожидаем подтверждения доступа от Telegram.';
  if (error.status === 0)
    return 'Не удалось связаться с сервером. Проверьте соединение и повторите попытку.';
  if (error.status === 403 || error.status === 404)
    return 'Доступ утрачен или запись недоступна. Вернитесь в кабинет и обновите данные.';
  if (error.code === 'club_limit_unset')
    return 'Лимит заведений пока не настроен. Обратитесь к владельцу платформы. Существующие заведения доступны.';
  if (error.code === 'club_limit_reached')
    return 'Лимит заведений исчерпан. Обратитесь к владельцу платформы для увеличения.';
  if (error.code === 'club_limit_below_usage')
    return 'Лимит не может быть меньше количества уже созданных заведений.';
  if (error.code === 'location_required' || error.code === 'location_not_found')
    return 'Выберите город и регион из списка. Если город не найден, уточните страну или название.';
  const date = error.businessDate
    ? ' (' + error.businessDate.split('-').reverse().join('.') + ')'
    : '';
  if (error.code === 'calendar_timezone_locked')
    return 'Часовой пояс уже используется в операционных ночах клуба. Сохраните профиль с текущим часовым поясом.';
  if (error.code === 'calendar_night_dependencies')
    return (
      'Ночь' +
      date +
      ' связана с событием, бронями, удержаниями или операционными записями. Календарь не сохранён.'
    );
  if (error.code === 'calendar_night_started')
    return (
      'Ночь' +
      date +
      ' уже началась или новые часы относятся к прошлому. Календарь не сохранён.'
    );
  if (error.code === 'calendar_night_overlap')
    return (
      'Ночь' +
      date +
      ' пересекается с другой клубной ночью. Проверьте даты и часы.'
    );
  if (error.code === 'calendar_night_invalid')
    return (
      'Для ночи' + date + ' нельзя рассчитать интервал с учётом перевода часов.'
    );
  if (error.code === 'calendar_night_cutover_required')
    return 'Согласование ночей пока доступно только для неопубликованных клубов.';
  if (error.code === 'version_conflict')
    return 'Запись уже изменена. Обновите данные перед повторным действием.';
  if (error.code === 'client_not_empty')
    return 'Архивирование недоступно: у организации есть заведения, активные права или действующие приглашения. Обновите данные.';
  if (error.code === 'client_archived')
    return 'Организация находится в архиве. Доступ и принятие приглашений недоступны.';
  if (error.code === 'duplicate_application')
    return 'Уже есть сохранённое заведение или заявка с такими названием и адресом. Откройте сохранённую запись и уточните местоположение.';
  if (error.code === 'invalid_transition')
    return 'Действие больше недоступно в текущем состоянии. Обновите данные.';
  if (error.code === 'idempotency_conflict')
    return 'Команда уже использована с другими данными. Обновите состояние.';
  if (error.code === 'invitation_link_unavailable')
    return 'Telegram-ссылка недоступна: требуется настройка платформенного бота. Приглашение не создано. Сообщите администратору платформы.';
  if (error.status === 400)
    return 'Проверьте заполненные поля и повторите действие.';
  return 'Не удалось загрузить данные. Повторите попытку.';
}

export function authorityLost(error: unknown): boolean {
  return (
    error instanceof OnboardingError && error.code !== 'manager_step_up_required' &&
    [401, 403, 404].includes(error.status)
  );
}
