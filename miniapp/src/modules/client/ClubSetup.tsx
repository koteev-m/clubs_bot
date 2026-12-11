import { useEffect, useState, type ReactNode } from 'react';
import { TeamView, validTeam } from './team.types';
import type { BookingRulesView } from './ClubBookingRules';
import type { Preview } from './GuestBookingPreview';
import type { CalendarView } from './calendar';
import type { ClientLayout, ClientLayoutTable } from './layout.api';
import { authorityLost, OnboardingError } from './onboarding.api';
import { useRemote } from './onboarding.hooks';
import { businessRoleNames, type ClubProfile } from './onboarding.types';
import { availabilityReasons } from './tableAvailability';
import { FinanceView, validFinance } from './finance.types';
import { ModuleSettingsView, validModules } from './modules.types';
import { type Managers, validManagers } from './ClubManagers';
import type { Desk } from './clubNightDesk.types';

const configured = 'Настроено';
const needsSetup = 'Требует настройки';
const disconnected = 'Не подключено';
const unverified = 'Состояние пока невозможно проверить';
const pending = 'Проверяем…';

type Action = { label: string; open: () => void };
type Check = {
  status: string;
  detail: ReactNode;
  action?: Action;
};
type Remote<T> = { data?: T; loading: boolean; error?: unknown };

function unavailable<T>(remote: Remote<T>): Check {
  if (remote.loading)
    return { status: pending, detail: 'Загружаем данные клуба.' };
  return {
    status: unverified,
    detail: authorityLost(remote.error)
      ? 'Сведения недоступны с текущими правами.'
      : 'Сервер не подтвердил данные для этого клуба.',
  };
}

function validNightId(id: string | null | undefined): id is string {
  return typeof id === 'string' && /^[1-9][0-9]*$/.test(id);
}

type NightWindow = {
  businessDate: string;
  opensAt: string;
  closesAt: string;
  nightId?: string | null;
};

function sameNights(
  expected: NightWindow[],
  actual: NightWindow[],
  checkIds = false,
) {
  if (expected.length !== actual.length) return false;
  const byDate = new Map(actual.map((night) => [night.businessDate, night]));
  const expectedDates = new Set(expected.map((night) => night.businessDate));
  return (
    byDate.size === actual.length &&
    expectedDates.size === expected.length &&
    expected.every((night) => {
      const other = byDate.get(night.businessDate);
      return (
        other &&
        Date.parse(night.opensAt) === Date.parse(other.opensAt) &&
        Date.parse(night.closesAt) === Date.parse(other.closesAt) &&
        (!checkIds || (night.nightId ?? null) === (other.nightId ?? null))
      );
    })
  );
}

function isPlaced(table: ClientLayoutTable) {
  return [table.x, table.y].every(
    (value) => typeof value === 'number' && value >= 0 && value <= 1,
  );
}

function Row({
  title,
  check,
  disabled,
}: {
  title: string;
  check: Check;
  disabled?: boolean;
}) {
  return (
    <li className="ob-setup-row">
      <h3>{title}</h3>
      <p>
        <strong>{check.status}</strong>
      </p>
      <div className="po-muted">{check.detail}</div>
      {check.action && (
        <button
          type="button"
          className="ob-button"
          onClick={check.action.open}
          disabled={disabled}
        >
          {check.action.label}
        </button>
      )}
    </li>
  );
}

export default function ClubSetup({
  credential,
  profile,
  navigationBlocked = false,
  openProfile,
  openLayout,
  openFinance,
  openModules,
  openTeam,
  openManagers,
  openTableConditions,
  openWorkspace,
  openCalendar,
  openBookingRules,
  openBookingPreview,
  openManagedBot,
}: {
  credential: string;
  profile: ClubProfile;
  navigationBlocked?: boolean;
  openProfile?: () => void;
  openLayout?: () => void;
  openFinance?: () => void;
  openModules?: () => void;
  openTeam?: () => void;
  openManagers?: () => void;
  openTableConditions?: () => void;
  openWorkspace?: () => void;
  openCalendar?: () => void;
  openBookingRules?: () => void;
  openBookingPreview?: () => void;
  openManagedBot?: () => void;
}) {
  const base = '/api/client/clubs/' + profile.id;
  const options = { retainOnForeground: true };
  const canReadTeam =
    !profile.businessRole &&
    profile.permissions.includes('client.club.team.manage');
  const teamRead = useRemote<TeamView>(
    credential,
    canReadTeam ? base + '/team' : null,
    undefined,
    options,
  );
  const team =
    teamRead.data?.clubId === profile.id &&
    teamRead.data.clientId === profile.clientId &&
    validTeam(teamRead.data)
      ? teamRead.data
      : undefined;
  const canReadManagers = profile.permissions.some((permission) =>
    [
      'client.club.operations.team.manage',
      'client.staff.assign.club_manager',
    ].includes(permission),
  );
  const managersRead = useRemote<Managers>(
    credential,
    canReadManagers ? base + '/managers' : null,
    undefined,
    options,
  );
  const managers =
    managersRead.data?.clubId === profile.id &&
    managersRead.data.clientId === profile.clientId &&
    validManagers(managersRead.data)
      ? managersRead.data
      : undefined;
  const canReadFinance = profile.permissions.includes(
    'client.club.finance.read',
  );
  const canReadModules = profile.permissions.includes(
    'client.club.modules.read',
  );
  const modulesRead = useRemote<ModuleSettingsView>(
    credential,
    canReadModules ? base + '/modules-settings' : null,
    undefined,
    options,
  );
  const modules =
    modulesRead.data?.clubId === profile.id &&
    modulesRead.data.clientId === profile.clientId &&
    /^[1-9][0-9]*$/.test(modulesRead.data.version) &&
    validModules(modulesRead.data)
      ? modulesRead.data
      : undefined;
  const financeRead = useRemote<FinanceView>(
    credential,
    canReadFinance ? base + '/finance/template' : null,
    undefined,
    options,
  );
  const finance =
    financeRead.data?.clubId === profile.id &&
    financeRead.data.clientId === profile.clientId &&
    /^[1-9][0-9]*$/.test(financeRead.data.version) &&
    validFinance(financeRead.data)
      ? financeRead.data
      : undefined;
  const layoutRead = useRemote<ClientLayout>(
    credential,
    base + '/layout',
    undefined,
    options,
  );
  const calendarRead = useRemote<CalendarView>(
    credential,
    base + '/calendar',
    undefined,
    options,
  );
  const rulesRead = useRemote<BookingRulesView>(
    credential,
    base + '/booking-rules',
    undefined,
    options,
  );
  const previewRead = useRemote<Preview>(
    credential,
    profile.canPreviewBooking ? base + '/booking-preview' : null,
    undefined,
    options,
  );

  const layout =
    layoutRead.data?.clubId === profile.id &&
    layoutRead.data.clientId === profile.clientId &&
    layoutRead.data.permissions?.includes('client.club.read') &&
    Array.isArray(layoutRead.data.halls)
      ? layoutRead.data
      : undefined;
  const calendar =
    calendarRead.data?.clubId === profile.id &&
    calendarRead.data.timezone === profile.timezone &&
    Array.isArray(calendarRead.data.nights) &&
    Array.isArray(calendarRead.data.invalidDates)
      ? calendarRead.data
      : undefined;
  const rules =
    rulesRead.data?.clubId === profile.id &&
    rulesRead.data.timezone === profile.timezone &&
    /^[1-9][0-9]*$/.test(rulesRead.data.version) &&
    Array.isArray(rulesRead.data.nights)
      ? rulesRead.data
      : undefined;
  const preview =
    previewRead.data?.clubId === profile.id &&
    previewRead.data.timezone === profile.timezone &&
    Array.isArray(previewRead.data.nights) &&
    ['GUEST_BOOKING_DISABLED', 'TABLE_MAPPING_REQUIRED'].includes(
      previewRead.data.bookingBlocker,
    )
      ? previewRead.data
      : undefined;
  const now = Date.now();
  const nearestNight = calendar?.nights
    .filter((night) => Date.parse(night.closesAt) > now)
    .sort(
      (first, second) => Date.parse(first.opensAt) - Date.parse(second.opensAt),
    )[0];
  const nearestNightId = nearestNight?.nightId;
  const canReadOperations = profile.permissions.includes(
    'client.club.operations.read',
  );
  const operationsRead = useRemote<
    Pick<
      Desk,
      'clubId' | 'clientId' | 'night' | 'blocked' | 'future' | 'historical'
    >
  >(
    credential,
    canReadOperations && validNightId(nearestNightId)
      ? base + '/operations/nights/' + nearestNightId
      : null,
    undefined,
    options,
  );
  const operations =
    operationsRead.data?.clubId === profile.id &&
    operationsRead.data.clientId === profile.clientId &&
    operationsRead.data.night?.id === nearestNightId &&
    operationsRead.data.night?.businessDate === nearestNight?.businessDate &&
    Date.parse(operationsRead.data.night?.opensAt ?? '') ===
      Date.parse(nearestNight?.opensAt ?? '') &&
    Date.parse(operationsRead.data.night?.closesAt ?? '') ===
      Date.parse(nearestNight?.closesAt ?? '') &&
    typeof operationsRead.data.future === 'boolean' &&
    typeof operationsRead.data.historical === 'boolean' &&
    !operationsRead.data.historical
      ? operationsRead.data
      : undefined;

  const previewRefused =
    authorityLost(previewRead.error) ||
    Boolean(previewRead.data && previewRead.data.clubId !== profile.id);
  const [previewBlocked, setPreviewBlocked] = useState(false);
  useEffect(() => {
    if (previewRefused) setPreviewBlocked(true);
    else if (preview) setPreviewBlocked(false);
  }, [previewRefused, preview]);
  const previewError = previewRead.error;
  const previewTemporarilyUnavailable =
    previewError instanceof OnboardingError &&
    (previewError.status === 0 || previewError.status >= 500);
  const calendarRulesMatch = Boolean(
    calendar && rules && sameNights(calendar.nights, rules.nights),
  );
  const calendarPreviewMatches = Boolean(
    calendar && preview && sameNights(calendar.nights, preview.nights, true),
  );
  const snapshotsDisagree = Boolean(
    (calendar && rules && !calendarRulesMatch) ||
      (calendar && preview && !calendarPreviewMatches),
  );
  const invalidNightData = Boolean(
    (calendarRead.data && !calendar) ||
      (rulesRead.data && !rules) ||
      (previewRead.data && !preview),
  );
  const nightReads = [
    calendarRead,
    rulesRead,
    ...(profile.canPreviewBooking ? [previewRead] : []),
  ];
  const nightReadsPending = nightReads.some(
    ({ loading, revalidating }) => loading || revalidating,
  );
  const checkAgain = () => {
    calendarRead.refresh();
    rulesRead.refresh();
    previewRead.refresh();
  };

  const missingProfile = [
    ['название', profile.name],
    ['страну', profile.countryCode],
    ['город', profile.city],
    ['адрес', profile.address],
    ['часовой пояс', profile.timezone],
  ]
    .filter(([, value]) => !value?.trim())
    .map(([label]) => label);
  const profileCheck: Check = {
    status: missingProfile.length ? needsSetup : configured,
    detail: missingProfile.length
      ? 'Проверьте ' + missingProfile.join(', ') + '.'
      : profile.description.trim()
        ? 'Название, местоположение, часовой пояс и описание сохранены.'
        : 'Название, местоположение и часовой пояс сохранены. Описание пока не добавлено.',
    action: openProfile
      ? {
          label: profile.permissions.includes('client.club.profile.write')
            ? 'Редактировать профиль'
            : 'Открыть профиль',
          open: openProfile,
        }
      : undefined,
  };

  const halls = layout?.halls ?? [];
  const tables = halls.flatMap((hall) => hall.tables);
  const plans = halls.filter((hall) => Boolean(hall.plan)).length;
  const placements = halls.reduce(
    (total, hall) =>
      total + (hall.plan ? hall.tables.filter(isPlaced).length : 0),
    0,
  );
  const layoutCheck: Check = layout
    ? {
        status:
          halls.length > 0 && plans === halls.length ? configured : needsSetup,
        detail: halls.length ? (
          <ul>
            {halls.map((hall) => (
              <li key={hall.id}>
                {hall.name} ·{' '}
                {hall.plan ? 'Схема сохранена' : 'Схема не загружена'}
              </li>
            ))}
          </ul>
        ) : (
          'Добавьте зал и загрузите его схему.'
        ),
      }
    : unavailable(layoutRead);
  const tablesCheck: Check = layout
    ? {
        status:
          halls.length > 0 &&
          halls.every(
            (hall) =>
              hall.plan &&
              hall.tables.length > 0 &&
              hall.tables.every(isPlaced),
          )
            ? configured
            : needsSetup,
        detail: tables.length ? (
          <>
            <p>
              На схемах размещено столов: {placements} из {tables.length}.
            </p>
            <ul>
              {halls.map((hall) => (
                <li key={hall.id}>
                  {hall.name} ·{' '}
                  {hall.tables.length === 0
                    ? 'Нет столов'
                    : hall.plan
                      ? 'Без размещения: ' +
                        hall.tables.filter((table) => !isPlaced(table)).length
                      : 'Загрузите схему для размещения столов'}
                </li>
              ))}
            </ul>
          </>
        ) : (
          'Добавьте физические столы и разместите их на схемах.'
        ),
      }
    : unavailable(layoutRead);

  const materialized =
    calendar?.nights.filter((night) => validNightId(night.nightId)).length ?? 0;
  const calendarCheck: Check = calendar
    ? {
        status: snapshotsDisagree
          ? unverified
          : nightReadsPending
            ? pending
            : materialized > 0 &&
                materialized === calendar.nights.length &&
                calendar.invalidDates.length === 0
              ? configured
              : needsSetup,
        detail: (
          <>
            <p>
              Сформировано ближайших ночей: {materialized} из{' '}
              {calendar.nights.length}.
            </p>
            {calendar.nights.length === 0 ? (
              <p>
                В ближайшем расписании нет ночей. Добавьте рабочие дни и часы.
              </p>
            ) : materialized < calendar.nights.length ? (
              <p>Сформируйте рассчитанные ночи в календаре.</p>
            ) : null}
            {calendar.invalidDates.length > 0 && (
              <p>Для части дат нужно уточнить часы работы.</p>
            )}
          </>
        ),
      }
    : unavailable(calendarRead);

  const inconsistent =
    rules?.nights.filter((night) => night.cutoffAtOrBeforeOpen).length ?? 0;
  const rulesCheck: Check = rules
    ? {
        status: snapshotsDisagree
          ? unverified
          : nightReadsPending
            ? pending
            : rules.version === '1' || inconsistent > 0
              ? needsSetup
              : !calendarRulesMatch || rules.nights.length === 0
                ? unverified
                : configured,
        detail: (
          <>
            <p>
              {rules.version === '1'
                ? 'Действуют исходные значения. Проверьте и сохраните правила клуба.'
                : 'Индивидуальные правила сохранены.'}
            </p>
            {inconsistent > 0 && (
              <p>
                Для {inconsistent} ночей проверьте время окончания приёма
                броней.
              </p>
            )}
          </>
        ),
      }
    : unavailable(rulesRead);

  const tableIssues = [
    'TABLE_UNLINKED',
    'TABLE_LINK_MISMATCH',
    'BOOKING_TABLE_INACTIVE',
    'LAYOUT_INACTIVE',
  ] as const;
  const tableCounts = tableIssues.map((reason) => ({
    reason,
    count: tables.filter((table) => table.bookingLinkStatus === reason).length,
  }));
  const activeLinks = tables.filter(
    (table) => table.bookingLinkStatus === 'ACTIVE_LINK',
  ).length;
  const unknownTables =
    tables.length -
    activeLinks -
    tableCounts.reduce((total, item) => total + item.count, 0);
  const depositCount = tables.filter(
    (table) =>
      typeof table.bookingDeposit === 'string' &&
      /^\d+(?:\.\d+)?$/.test(table.bookingDeposit),
  ).length;
  const canEditTables = profile.permissions.includes(
    'client.club.layout.write',
  );
  const depositCheck: Check = layout
    ? {
        status:
          tables.length > 0 && depositCount === tables.length
            ? configured
            : needsSetup,
        detail: tables.length
          ? `Минимум сохранён для ${depositCount} из ${tables.length} столов. Ноль означает работу без минимального депозита.`
          : 'Добавьте столы и задайте минимальный депозит для каждого.',
        action:
          canEditTables &&
          openTableConditions &&
          tables.some((table) => table.depositRule)
            ? { label: 'Условия столов', open: openTableConditions }
            : openLayout
              ? { label: 'Открыть залы и столы', open: openLayout }
              : undefined,
      }
    : unavailable(layoutRead);
  const tableLinks: Check = layout
    ? {
        status:
          tables.length === 0
            ? needsSetup
            : tables.every(
                  (table) => table.bookingLinkStatus === 'TABLE_UNLINKED',
                )
              ? disconnected
              : unknownTables > 0
                ? unverified
                : activeLinks === tables.length
                  ? configured
                  : needsSetup,
        detail: tables.length ? (
          <>
            <p>
              Активных подтверждённых связей: {activeLinks} из {tables.length}.
            </p>
            {tableCounts
              .filter(({ count }) => count > 0)
              .map(({ reason, count }) => (
                <p key={reason}>
                  {availabilityReasons[reason]} Столов: {count}.
                </p>
              ))}
            {unknownTables > 0 && (
              <p>Статус связи пока неизвестен для столов: {unknownTables}.</p>
            )}
            <p>
              Доступность стола зависит от выбранной ночи. Её можно проверить в
              закрытом предпросмотре, если он доступен.
            </p>
          </>
        ) : (
          'В залах клуба пока нет физических столов.'
        ),
      }
    : unavailable(layoutRead);

  const verifiedNights =
    preview?.nights.filter(
      (night) =>
        validNightId(night.nightId) && night.eventStatus === 'VERIFIED',
    ).length ?? 0;
  const unlinkedNights =
    preview?.nights.filter((night) => night.eventStatus === 'UNLINKED')
      .length ?? 0;
  const invalidLinks =
    preview?.nights.filter((night) => night.eventStatus === 'INVALID_LINK')
      .length ?? 0;
  const unsavedNights =
    preview?.nights.filter((night) => night.eventStatus === 'NOT_MATERIALIZED')
      .length ?? 0;
  const unknownNights =
    (preview?.nights.length ?? 0) -
    verifiedNights -
    unlinkedNights -
    invalidLinks -
    unsavedNights;
  const nightLinks: Check = preview
    ? {
        status: snapshotsDisagree
          ? unverified
          : nightReadsPending
            ? pending
            : !calendarPreviewMatches
              ? unverified
              : preview.nights.length === 0
                ? needsSetup
                : verifiedNights === preview.nights.length
                  ? configured
                  : unlinkedNights === preview.nights.length
                    ? disconnected
                    : unlinkedNights + invalidLinks + unsavedNights > 0
                      ? needsSetup
                      : unverified,
        detail:
          preview.nights.length === 0 ? (
            'Нет ближайших ночей для проверки связи с событиями.'
          ) : (
            <>
              <p>
                Связь и время события проверены: {verifiedNights} из{' '}
                {preview.nights.length}.
              </p>
              {unlinkedNights > 0 && (
                <p>Без связанного события: {unlinkedNights}.</p>
              )}
              {invalidLinks > 0 && (
                <p>Связь не подтверждает расписание ночи: {invalidLinks}.</p>
              )}
              {unsavedNights > 0 && (
                <p>Рассчитаны, но ещё не сформированы: {unsavedNights}.</p>
              )}
              {unknownNights > 0 && (
                <p>Не удалось проверить сведения для ночей: {unknownNights}.</p>
              )}
            </>
          ),
      }
    : profile.canPreviewBooking
      ? unavailable(previewRead)
      : {
          status: unverified,
          detail:
            'Проверка связей ночей доступна владельцу в закрытом предпросмотре.',
        };

  const activeGroups = new Set(
    finance?.revenueGroups
      .filter((group) => group.enabled)
      .map((group) => group.id),
  );
  const activeArticles =
    finance?.revenueArticles.filter(
      (article) => article.enabled && activeGroups.has(article.groupId),
    ) ?? [];
  const unclassified = activeArticles.filter(
    (article) => !article.reportSource,
  );
  const financeCheck: Check = finance
    ? {
        status:
          finance.reportSourcesEnabled !== true ||
          typeof finance.automaticReady !== 'boolean'
            ? unverified
            : finance.automaticReady
              ? configured
              : needsSetup,
        detail: (
          <>
            <p>
              Типов браслетов:{' '}
              {finance.bracelets.filter((item) => item.enabled).length}.
              Активных статей: {activeArticles.length}.
            </p>
            {finance.reportSourcesEnabled !== true ||
            typeof finance.automaticReady !== 'boolean' ? (
              <p>Сервер пока не подтвердил классификацию источников выручки.</p>
            ) : finance.automaticReady ? (
              <p>
                {activeArticles.length
                  ? 'Источники выручки заданы для новых смен.'
                  : 'Активных ручных статей нет. Новые смены учитывают фактические поступления по столам автоматически.'}
              </p>
            ) : (
              <>
                <p>
                  Укажите источники выручки. До завершения настройки новые смены
                  открываются по прежней модели.
                </p>
                {unclassified.length > 0 && (
                  <ul>
                    {unclassified.map((article) => (
                      <li key={article.id}>{article.name}</li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </>
        ),
      }
    : canReadFinance
      ? unavailable(financeRead)
      : {
          status: unverified,
          detail: 'Нет права чтения финансовых настроек этого клуба.',
        };
  const operationsLinks: Record<string, Action | undefined> = {
    working_calendar_review_required: openCalendar && {
      label: 'Открыть календарь',
      open: openCalendar,
    },
    working_night_unprepared: openCalendar && {
      label: 'Проверить календарь',
      open: openCalendar,
    },
    working_tables_unprepared: openLayout && {
      label: 'Проверить залы и столы',
      open: openLayout,
    },
    working_layout_review_required: openLayout && {
      label: 'Проверить залы и столы',
      open: openLayout,
    },
  };
  const operationsCheck: Check = !canReadOperations
    ? {
        status: unverified,
        detail: 'Для проверки нужен доступ к рабочей ночи клуба.',
      }
    : !calendar
      ? unavailable(calendarRead)
      : !validNightId(nearestNightId)
        ? {
            status: needsSetup,
            detail: 'Сформируйте ближайшую операционную ночь.',
            action: openCalendar
              ? { label: 'Открыть календарь', open: openCalendar }
              : undefined,
          }
        : !operations || operationsRead.revalidating
          ? unavailable({
              ...operationsRead,
              loading: operationsRead.loading || operationsRead.revalidating,
            })
          : {
              status: operations.blocked
                ? needsSetup
                : 'Готовность подтверждена',
              detail: operations.blocked
                ? ({
                    working_calendar_review_required:
                      'Проверьте часовой пояс и пересечения в расписании.',
                    working_night_unprepared:
                      'Проверьте расписание и активные столы.',
                    working_tables_unprepared:
                      'Проверьте активные залы и столы.',
                    working_layout_review_required:
                      'Проверьте номера и вместимость столов.',
                    working_club_preparing:
                      'Подготовка рабочих операций продолжается. Проверьте состояние позже.',
                    working_club_review_required:
                      'Рабочие операции ожидают проверки службой поддержки.',
                  }[operations.blocked] ??
                  'Сервер пока не подтвердил готовность этой ночи.')
                : operations.future
                  ? 'Ближайшая ночь подготовлена. Посадка и регистрация фактических оплат доступны во время ночи при наличии полномочий.'
                  : 'Сервер подтвердил текущую ночь и рабочие столы. Действия зависят от полномочий сотрудника.',
              action:
                (operations.blocked && operationsLinks[operations.blocked]) ||
                (openWorkspace
                  ? { label: 'Открыть рабочую панель', open: openWorkspace }
                  : undefined),
            };

  return (
    <section className="po-card ob-card" aria-labelledby="club-setup">
      <h2 id="club-setup">Подготовка клуба</h2>
      <section aria-label="Гостевая публикация">
        <p className="cm-status">
          {profile.guestPublished === true
            ? 'Клуб опубликован в гостевой витрине'
            : profile.guestPublished === false
              ? 'Клуб не опубликован в гостевой витрине'
              : 'Публикация клуба не подтверждена'}
        </p>
        <p>
          Публикация выполняется отдельно от настройки клуба и подготовки
          операционной ночи.
        </p>
      </section>
      {(snapshotsDisagree ||
        invalidNightData ||
        Boolean(
          calendarRead.error ||
            rulesRead.error ||
            previewTemporarilyUnavailable,
        )) && (
        <div className="po-notice" role="status">
          <p>
            {snapshotsDisagree
              ? 'Ответы сервера о ближайших ночах расходятся. Повторите проверку.'
              : 'Не удалось проверить все сведения о ближайших ночах.'}
          </p>
          <button type="button" className="ob-button" onClick={checkAgain}>
            Повторить проверку ночей
          </button>
        </div>
      )}
      <h3>Настройки клуба</h3>
      <ul className="ob-setup-list">
        <Row
          disabled={navigationBlocked}
          title="Профиль клуба"
          check={profileCheck}
        />
        <Row
          title="Контакты для гостей"
          check={{
            status: profile.guestLink ? 'Гостевой канал доступен' : unverified,
            detail: profile.guestLink
              ? 'Гостевая ссылка доступна в разделе «Управление клубом».'
              : 'Публичной ссылки пока нет. Отдельный телефон или сайт клуба в этом профиле не настраиваются.',
          }}
        />
        <Row
          disabled={navigationBlocked}
          title="Залы и отдельные схемы"
          check={{
            ...layoutCheck,
            action:
              openLayout &&
              (!layoutRead.data || layout) &&
              !authorityLost(layoutRead.error)
                ? { label: 'Залы и столы', open: openLayout }
                : undefined,
          }}
        />
        <Row
          disabled={navigationBlocked}
          title="Столы и размещение"
          check={{
            ...tablesCheck,
            action:
              openLayout && halls.length > 0
                ? {
                    label: 'Открыть залы для работы со столами',
                    open: openLayout,
                  }
                : undefined,
          }}
        />
        <Row
          disabled={navigationBlocked}
          title="Календарь и сформированные ночи"
          check={{
            ...calendarCheck,
            action:
              openCalendar &&
              (!calendarRead.data || calendar) &&
              !authorityLost(calendarRead.error)
                ? { label: 'Календарь клуба', open: openCalendar }
                : undefined,
          }}
        />
        <Row
          disabled={navigationBlocked}
          title="Правила бронирования"
          check={{
            ...rulesCheck,
            action:
              openBookingRules &&
              (!rulesRead.data || rules) &&
              !authorityLost(rulesRead.error)
                ? { label: 'Правила бронирования', open: openBookingRules }
                : undefined,
          }}
        />
        <Row
          disabled={navigationBlocked}
          title="Депозиты столов"
          check={depositCheck}
        />
        <Row
          disabled={navigationBlocked}
          title="Зоны залов"
          check={
            layout
              ? {
                  status:
                    halls.length > 0 &&
                    halls.every(
                      (hall) =>
                        (hall.zones?.length ?? 0) > 0 &&
                        hall.tables.every((table) =>
                          hall.zones?.some((zone) => zone.id === table.zoneId),
                        ),
                    )
                      ? configured
                      : needsSetup,
                  detail: (
                    <ul>
                      {halls.map((hall) => (
                        <li key={hall.id}>
                          {hall.name} · Зон: {hall.zones?.length ?? 0} · Столов
                          без подтверждённой зоны:{' '}
                          {hall.tables.filter((table) => !table.zoneId).length}
                        </li>
                      ))}
                    </ul>
                  ),
                  action: openLayout
                    ? { label: 'Настроить зоны', open: openLayout }
                    : undefined,
                }
              : unavailable(layoutRead)
          }
        />
        <Row
          disabled={navigationBlocked}
          title="Финансовый шаблон"
          check={{
            ...financeCheck,
            action:
              openFinance && canReadFinance && !authorityLost(financeRead.error)
                ? { label: 'Финансовые настройки', open: openFinance }
                : undefined,
          }}
        />
      </ul>
      <h3>Рабочие сценарии</h3>
      <ul className="ob-setup-list">
        <Row
          disabled={navigationBlocked}
          title="Рабочая ночь и столы"
          check={operationsCheck}
        />
        <Row
          disabled={navigationBlocked}
          title="Связи столов для бронирования"
          check={{
            ...tableLinks,
            action:
              openLayout && layout
                ? { label: 'Проверить столы', open: openLayout }
                : undefined,
          }}
        />
        <Row
          disabled={navigationBlocked}
          title="Дополнительные модули"
          check={{
            ...(modules
              ? {
                  status:
                    modules.earlyWindowMinutes === null
                      ? needsSetup
                      : 'Правило настроено · запуск недоступен',
                  detail: `Ранний приход: ${modules.earlyWindowMinutes === null ? 'время не задано' : modules.earlyWindowMinutes + ' мин после начала ночи'}. Лояльность, награды, розыгрыши и музыка требуют дальнейших решений и подключения.`,
                }
              : canReadModules
                ? unavailable(modulesRead)
                : {
                    status: unverified,
                    detail: 'Нет права чтения настроек модулей этого клуба.',
                  }),
            action:
              openModules && canReadModules && !authorityLost(modulesRead.error)
                ? { label: 'Настройки модулей', open: openModules }
                : undefined,
          }}
        />
        {profile.businessRole && (
          <Row
            disabled={navigationBlocked}
            title="Назначения сотрудников"
            check={{
              ...(managers
                ? {
                    status: managers.assignments.length
                      ? 'Есть действующие назначения'
                      : 'Нет действующих назначений в вашей области',
                    detail: (
                      <>
                        <p>
                          Активных назначений: {managers.assignments.length}.
                          Ожидающих приглашений: {managers.invitations.length}.
                        </p>
                        <ul>
                          {managers.roles.map((role) => (
                            <li key={role}>
                              {businessRoleNames[role]}:{' '}
                              {
                                managers.assignments.filter(
                                  (assignment) => assignment.role === role,
                                ).length
                              }
                            </li>
                          ))}
                        </ul>
                        <p>
                          Разрешения по каждому назначению доступны в карточке
                          сотрудника.
                        </p>
                      </>
                    ),
                  }
                : canReadManagers
                  ? unavailable(managersRead)
                  : {
                      status: unverified,
                      detail:
                        'Для просмотра назначений нужны полномочия управления командой.',
                    }),
              action:
                openManagers &&
                canReadManagers &&
                !authorityLost(managersRead.error)
                  ? { label: 'Команда и полномочия', open: openManagers }
                  : undefined,
            }}
          />
        )}
        <Row
          disabled={navigationBlocked}
          title="Связи ночей с событиями"
          check={{
            ...nightLinks,
            action:
              openBookingPreview &&
              profile.canPreviewBooking &&
              !previewRefused &&
              !previewBlocked
                ? { label: 'Гостевой предпросмотр', open: openBookingPreview }
                : undefined,
          }}
        />
        {!profile.businessRole && (
          <Row
            disabled={navigationBlocked}
            title="Команда"
            check={{
              ...(team
                ? {
                    status: team.members.some(
                      (member) => !member.owner && member.active,
                    )
                      ? 'Доступ сотрудников настроен'
                      : 'Команда пока не добавлена',
                    detail: `Активных сотрудников: ${team.members.filter((member) => !member.owner && member.active).length}. Ожидающих приглашений: ${team.invitations.filter((item) => ['issued', 'claimed'].includes(item.status)).length}. Команда не является обязательным условием подготовки или разрешением публичного запуска.`,
                  }
                : canReadTeam
                  ? unavailable(teamRead)
                  : {
                      status: 'Доступно владельцу',
                      detail:
                        'Управлять командой может только подтверждённый владелец этого клуба с отдельным разрешением.',
                    }),
              action:
                openTeam && canReadTeam && !authorityLost(teamRead.error)
                  ? { label: 'Команда клуба', open: openTeam }
                  : undefined,
            }}
          />
        )}
        <Row
          disabled={navigationBlocked}
          title="Отдельный бот клуба"
          check={{
            status: unverified,
            detail: openManagedBot
              ? 'Проверьте подключение отдельного Telegram-бота для этого клуба.'
              : 'Кабинет пока не получает статус отдельного бота. Night Concierge открывает доступ к платформе.',
            action: openManagedBot ? { label: 'Открыть настройки бота', open: openManagedBot } : undefined,
          }}
        />
      </ul>
    </section>
  );
}
