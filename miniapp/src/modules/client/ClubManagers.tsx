import { ManagerAccess, type AccessOption } from './ManagerAccess';
import { EffectiveActions, ManagerFields, ManagerProfileEditor } from './ManagerProfileEditor';
import { managerActions } from './managerCapabilities';
import InvitationDelivery, { invitationRole, invitationScope } from './InvitationDelivery';
import { useEffect, useMemo, useState } from 'react';
import { OnboardingError } from './onboarding.api';
import { permissionNames, roleNames, type StaffRole } from './team.types';
import {
  useClubConfiguration,
  type ConfigurationView,
} from './configuration.hooks';
import {
  businessRoleNames,
  invitationLabels,
  isManagerRole,
  type Invitation,
  type ManagerRole,
} from './onboarding.types';
import {
  CommandState,
  Field,
  RemoteState,
  Shell,
  useUnsavedChanges,
} from './OnboardingShared';

type Assignment = {
  positionTitle?: string;
  id: string;
  userId: string;
  displayName: string | null;
  recipientLabel?: string | null;
  username?: string | null;
  version: string;
  canRevoke: boolean;
};
type Delegation = { id: string; version: string; permission: string };
type Manager = Assignment & {
  managerSources?: Record<string, string>;
  accessOptions?: AccessOption[];
  role: ManagerRole;
  permissions?: string[];
  delegations?: Delegation[];
  supportPermissions?: string[];
  guestPermissions?: string[];
};
type LegacyAssignment = Assignment & { role: StaffRole };
type RevokedAssignment = Pick<Assignment, 'id' | 'recipientLabel' | 'displayName' | 'username'> & {
  role: ManagerRole | StaffRole;
  revokedAt: string;
};
const staffName = (item: Pick<Assignment, 'recipientLabel' | 'displayName' | 'username'>) =>
  item.recipientLabel || item.displayName || (item.username ? '@' + item.username : 'Сотрудник');
const staffRole = (role: ManagerRole | StaffRole) => isManagerRole(role) ? businessRoleNames[role] : roleNames[role];

function StaffIdentity({ item, club }: { item: Assignment & { role: ManagerRole | StaffRole }; club: string }) {
  return (
    <dl className="ob-team-identity">
      <dt>Имя в приглашении</dt><dd>{item.recipientLabel || 'Не сохранено'}</dd>
      <dt>Имя в Telegram</dt><dd>{item.displayName || 'Не сохранено'}</dd>
      {item.username && <><dt>Имя пользователя</dt><dd>@{item.username}</dd></>}
      <dt>Роль</dt><dd>{staffRole(item.role)}</dd>
      {item.positionTitle && <><dt>Должность</dt><dd>{item.positionTitle}</dd></>}
      <dt>Клуб</dt><dd>{club}</dd>
      <dt>Статус</dt><dd>Действует</dd>
    </dl>
  );
}
type ManagerInvitation = Invitation & {
  acceptanceMode: 'manager';
  role: ManagerRole;
};
export type Managers = ConfigurationView & {
  name: string;
  roles: ManagerRole[];
  managerOptions?: string[];
  rolePermissions?: Partial<Record<ManagerRole, string[]>>;
  delegablePermissions?: string[];
  canDelegatePromoterBooking?: boolean;
  canDelegatePromoterGuestLists?: boolean;
  assignableClubs?: { id: string; name: string }[];
  assignments: Manager[];
  legacyAssignments?: LegacyAssignment[];
  revokedAssignments?: RevokedAssignment[];
  revokedLegacyAssignments?: RevokedAssignment[];
  invitations: ManagerInvitation[];
  createdInvitationId?: string;
  invitationLink?: string;
};
const supportNames = {
  'support.view': 'просмотр обращений',
  'support.reply': 'ответы гостям',
  'support.status.manage': 'управление статусами',
};
const guestProgramNames = {
  'music.upload': 'загрузка музыки',
  'music.publish': 'публикация музыки и подтверждение прав',
  'invitations.issue': 'создание приглашений',
  'invitations.deliver': 'доставка приглашений через Telegram',
  'invitations.checkin': 'вход по приглашениям',
  'visits.correct': 'исправление отметок входа',
};
const sectionNames: Record<string, string> = {
  'client.club.profile.write': 'Профиль клуба',
  'client.club.layout.write': 'Залы и столы',
  'client.club.calendar.write': 'Календарь и расписание',
  'client.club.night.create': 'Формирование операционной ночи',
  'client.club.booking_rules.write': 'Правила бронирования',
};
const accessNames = managerActions;
const promoterDelegationNames = {
  'client.club.promoter.booking': 'Бронирование столов промоутером',
  'client.club.promoter.guest_lists': 'Гостевые списки промоутера',
};
const operationNames: Record<string, string> = {
  'client.club.read': 'Доступ к назначенному клубу',
  'client.club.calendar.write': 'Изменение календаря и расписания',
  'client.club.night.create': 'Формирование операционной ночи',
  'client.club.operations.read': 'Рабочая ночь, брони и столы',
  'client.club.operations.booking.write': 'Операции с бронированиями',
  'client.club.operations.seat': 'Посадка гостей',
  'client.club.operations.release': 'Освобождение стола',
  'client.club.operations.table_money.read': 'Просмотр поступлений по столам',
  'client.club.operations.deposit.record': 'Запись полученного депозита',
  'client.club.operations.top_up.record': 'Запись полученной доплаты',
  'client.club.operations.analytics.read': 'Операционная аналитика клуба',
  'client.club.operations.deposit_categories.write': 'Настройка категорий депозитов',
  'client.club.operations.team.manage': 'Назначения и делегирование команде',
  'client.staff.assign.club_manager': 'Назначение управляющих клубом',
  'client.staff.revoke.club_manager': 'Отзыв управляющих клубом',
  'client.club.reports.read': 'Просмотр отчётов клуба',
};
function permissionList(permissions: string[] = []) {
  return permissions.flatMap((code) => {
    const label = operationNames[code] ?? permissionNames[code];
    return label ? [{ code, label }] : [];
  });
}
function validHistory(items?: RevokedAssignment[]) {
  return items === undefined || (Array.isArray(items) && items.every((item) =>
    typeof item.id === 'string' && (isManagerRole(item.role) || Object.hasOwn(roleNames, item.role)) &&
    typeof item.revokedAt === 'string' && Number.isFinite(Date.parse(item.revokedAt))));
}
const sources = ['FLOOR_MANAGER', 'ENTRANCE_MANAGER', 'FINANCE_MANAGER'];
function employeeCards(data: Managers): Managers {
  if (!data.managerOptions?.length) return data;
  const roles = data.roles.filter(role => !sources.slice(1).includes(role));
  const groups = new Map<string, Manager[]>();
  for (const item of data.assignments) {
    if (sources.includes(item.role)) {
      const group = groups.get(item.userId) ?? [];
      group.push(item);
      groups.set(item.userId, group);
    }
  }
  const assignments = data.assignments.flatMap(item => {
    if (!sources.includes(item.role)) return [item];
    const group = groups.get(item.userId)!;
    group.sort((a, b) => sources.indexOf(a.role) - sources.indexOf(b.role));
    if (group[0] !== item) return [];
    const canRevoke = group.every(source => source.canRevoke);
    const editable = canRevoke && group.every(source => source.accessOptions?.length);
    const enabled = new Set(group.flatMap(source =>
      source.accessOptions?.filter(option => option.enabled).map(option => option.permission) ?? []));
    return [{
      ...item, canRevoke,
      positionTitle: group.find(source => source.positionTitle)?.positionTitle,
      managerSources: Object.fromEntries(group.map(source => [source.id, source.version])),
      accessOptions: editable ? item.accessOptions?.map(option =>
        ({ ...option, enabled: enabled.has(option.permission) })) : undefined,
    }];
  });
  return { ...data, roles, assignments };
}

export function validManagers(view: Managers) {
  return (
    typeof view.name === 'string' &&
    Array.isArray(view.roles) &&
    view.roles.every(isManagerRole) &&
    (view.rolePermissions === undefined ||
      Object.entries(view.rolePermissions).every(([role, codes]) =>
        isManagerRole(role) && Array.isArray(codes) && codes.every((value) => typeof value === 'string'),
      )) &&
    (view.delegablePermissions === undefined ||
      (Array.isArray(view.delegablePermissions) &&
        view.delegablePermissions.every((code) => Object.hasOwn(sectionNames, code)))) &&
    (view.assignableClubs === undefined ||
      (Array.isArray(view.assignableClubs) &&
        view.assignableClubs.every(
          (club) =>
            /^[1-9]\d*$/.test(club.id) && typeof club.name === 'string',
        ))) &&
    (view.managerOptions === undefined || (Array.isArray(view.managerOptions) &&
      view.managerOptions.every(code => Object.hasOwn(managerActions, code)))) &&
    Array.isArray(view.assignments) &&
    view.assignments.every(
      (item) =>
        typeof item.id === 'string' &&
        isManagerRole(item.role) &&
        /^[1-9]\d*$/.test(item.version) &&
        (item.delegations === undefined ||
          (Array.isArray(item.delegations) && item.delegations.every(
            (grant) =>
              typeof grant.id === 'string' &&
              /^[1-9]\d*$/.test(grant.version) &&
              (Object.hasOwn(accessNames, grant.permission) || Object.hasOwn(promoterDelegationNames, grant.permission)),
          ))),
    ) &&
    view.assignments.every(item => item.accessOptions === undefined ||
      (Array.isArray(item.accessOptions) && item.accessOptions.every(option =>
        Object.hasOwn(accessNames, option.permission) && typeof option.enabled === 'boolean'))) &&
    (view.legacyAssignments === undefined ||
      (Array.isArray(view.legacyAssignments) &&
        view.legacyAssignments.every(
          (item) =>
            typeof item.id === 'string' &&
            Object.hasOwn(roleNames, item.role) &&
            /^[1-9]\d*$/.test(item.version) &&
            typeof item.canRevoke === 'boolean',
        ))) &&
    validHistory(view.revokedAssignments) && validHistory(view.revokedLegacyAssignments) &&
    Array.isArray(view.invitations) &&
    view.invitations.every(
      (item) =>
        item.acceptanceMode === 'manager' &&
        item.clubId === view.clubId &&
        item.clientId === view.clientId &&
        isManagerRole(item.role) &&
        item.status in invitationLabels &&
        Array.isArray(item.availableActions),
    )
  );
}
type Props = {
  inviting: boolean;
  receiptId?: string;
  issued: (id: string) => void;
  openInvite: () => void;
  credential: string;
  id: string;
  back: () => void;
  reportDirty: (dirty: boolean) => void;
  reportPending: (pending: boolean) => void;
};
type Intent = {
  id: string;
  version: string;
  clubVersion: string;
  action:
    | 'confirm'
    | 'revoke_invitation'
    | 'revoke_assignment'
    | 'revoke_legacy_assignment';
};

import { PromoEditor } from './PromoPanel';
export default function ClubManagers({
  inviting,
  receiptId,
  issued: showDelivery,
  openInvite,
  credential,
  id,
  back,
  reportDirty,
  reportPending,
}: Props) {
  const { view: roster, remote, command, blocked, denied, run } =
    useClubConfiguration<Managers>(
      credential,
      id,
      '/managers',
      validManagers,
      ['canWrite', 'roles', 'assignableClubs', 'rolePermissions', 'delegablePermissions', 'managerOptions'],
    );
  const view = useMemo(() => roster && employeeCards(roster), [roster]);
  const [label, setLabel] = useState('');
  const [extraClubIds, setExtraClubIds] = useState<string[]>([]);
  const [chosenRole, setRole] = useState<ManagerRole>('CLUB_MANAGER');
  const role = view?.roles.includes(chosenRole) ? chosenRole : view?.roles[0] ?? chosenRole;
  const team = Boolean(view?.roles.includes('FLOOR_MANAGER'));
  const [personal, setPersonal] = useState({ title: '', actions: [] as string[] });
  const flexible = role === 'FLOOR_MANAGER' && Boolean(view?.managerOptions?.length);
  const packagePermissions = permissionList(view?.rolePermissions?.[role]);
  const [intent, setIntent] = useState<Intent>();
  const [panel, setPanel] = useState<'active' | 'invitations' | 'history'>('active');
  const [selected, setSelected] = useState<{ id: string; legacy: boolean }>();
  const [refused, setRefused] = useState(false);
  const refresh = remote.refresh;
  useEffect(() => {
    if (
      command.error instanceof OnboardingError &&
      command.error.status === 403
    ) {
      setRefused(true);
      refresh();
    }
  }, [command.error, refresh]);
  const [input, setInput] = useState('');
  const [issued, setIssued] = useState<{ id: string; link?: string }>();
  const [editorDirty, setEditorDirty] = useState(false);
  const leave = useUnsavedChanges(
    Boolean(
      editorDirty || label || personal.title || personal.actions.length ||
        chosenRole !== 'CLUB_MANAGER' ||
        extraClubIds.length ||
        intent ||
        command.unknown,
    ),
    reportDirty,
  );
  useEffect(() => {
    reportPending(command.blocked && !denied);
    return () => reportPending(false);
  }, [command.blocked, denied, reportPending]);
  useEffect(() => {
    if (denied) {
      setLabel('');
      setPersonal({ title: '', actions: [] });
      setSelected(undefined);
      setPanel('active');
      setIntent(undefined);
      setInput('');
      setIssued(undefined);
      setExtraClubIds([]);
      setRole('CLUB_MANAGER');
    }
  }, [denied]);
  const issuedInvitation = view?.invitations.find(
    (i) =>
      i.id === receiptId &&
      i.status === 'issued' &&
      i.availableActions.includes('revoke'),
  );
  useEffect(() => {
    if (view && issued && !issuedInvitation) setIssued(undefined);
  }, [view, issued, issuedInvitation]);
  const otherClubs =
    view?.assignableClubs?.filter((club) => club.id !== id) ?? [];
  const clubIds = [
    id,
    ...otherClubs
      .filter((club) => extraClubIds.includes(club.id))
      .map((club) => club.id),
  ];
  const currentManager = selected && !selected.legacy ? view?.assignments.find(({ id }) => id === selected.id) : undefined;
  const currentLegacy = selected?.legacy ? view?.legacyAssignments?.find(({ id }) => id === selected.id) : undefined;
  const currentStaff = currentManager ?? currentLegacy;
  const history = [...(view?.revokedAssignments ?? []), ...(view?.revokedLegacyAssignments ?? [])]
    .sort((a, b) => b.revokedAt.localeCompare(a.revokedAt));
  function resetIntent() {
    setIntent(undefined);
    setInput('');
  }
  const invitation = view?.invitations.find((i) => i.id === intent?.id);
  const isAssignment =
    intent?.action === 'revoke_assignment' ||
    intent?.action === 'revoke_legacy_assignment';
  const legacyAssignment =
    intent?.action === 'revoke_legacy_assignment'
      ? view?.legacyAssignments?.find((item) => item.id === intent.id)
      : undefined;
  const managerAssignment =
    intent?.action === 'revoke_assignment'
      ? view?.assignments.find((item) => item.id === intent.id)
      : undefined;
  const assignment = legacyAssignment || managerAssignment;
  const validIntent =
    view &&
    intent &&
    intent.clubVersion === view.version &&
    (isAssignment
      ? assignment?.canRevoke === true &&
        assignment.version === intent.version &&
        input.trim().length > 0
      : invitation?.version === intent.version &&
        invitation.availableActions.includes(
          intent.action === 'confirm' ? 'confirm' : 'revoke',
        ) &&
        (intent.action !== 'confirm' || /^\d{6}$/.test(input)));
  const begin = (
    item: { id: string; version: string },
    action: Intent['action'],
  ) => {
    if (view && !blocked) {
      command.reset();
      setRefused(false);
      setInput('');
      setIntent({
        id: item.id,
        version: item.version,
        clubVersion: view.version,
        action,
      });
    }
  };
  return (
    <Shell
      title={
        inviting
          ? team ? 'Пригласить сотрудника' : 'Пригласить управляющего'
          : receiptId
            ? team ? 'Приглашение в команду' : 'Приглашение управляющего'
            : currentStaff ? staffName(currentStaff) : team ? 'Команда клуба' : 'Управляющие'
      }
      subtitle={currentStaff ? undefined : view?.name}
      back={() => {
        if (command.blocked && !denied) return;
        if (intent && !denied) { resetIntent(); return; }
        if (currentStaff && !denied) { if (leave()) setSelected(undefined); return; }
        if (panel !== 'active' && !denied) { setPanel('active'); return; }
        if (denied || leave()) back();
      }}
      backDisabled={command.blocked && !denied}
    >
      <RemoteState {...remote} />
      {refused && (
        <p className="po-notice" role="alert">
          Это действие недоступно. Проверьте действующие назначения.
        </p>
      )}
      {view && (
        <>
          {inviting || receiptId ? (
            <section className="po-card ob-card">
              {inviting && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (
                      blocked ||
                      intent ||
                      !label.trim() ||
                      !view.roles.includes(role)
                    )
                      return;
                    run(
                      {
                        action: 'invite',
                        expectedVersion: view.version,
                        recipientLabel: label.trim(),
                        role,
                        ...(flexible ? { positionTitle: personal.title.trim(), managerActions: personal.actions } : {}),
                        ...(role === 'NETWORK_MANAGER' && clubIds.length > 1
                          ? { clubIds }
                          : {}),
                      },
                      (result) => {
                        setLabel('');
                        setPersonal({ title: '', actions: [] });
                        setRole('CLUB_MANAGER');
                        setExtraClubIds([]);
                        setIssued(
                          result.createdInvitationId
                            ? {
                                id: result.createdInvitationId,
                                link: result.invitationLink,
                              }
                            : undefined,
                        );
                        if (result.createdInvitationId) showDelivery(result.createdInvitationId);
                      },
                    );
                  }}
                >
                  <p>Заведение: {view.name}</p>
                  <Field label="Имя получателя">
                    <input
                      maxLength={255}
                      value={label}
                      disabled={blocked || Boolean(intent)}
                      onChange={(event) => setLabel(event.target.value)}
                    />
                  </Field>
                  <Field label={team ? "Роль сотрудника" : "Роль управляющего"}>
                    <select
                      value={role}
                      disabled={blocked || Boolean(intent)}
                      onChange={(event) => {
                        setRole(event.target.value as ManagerRole);
                        setPersonal({ title: '', actions: [] });
                        setExtraClubIds([]);
                      }}
                    >
                      {view.roles.map((code) => (
                        <option key={code} value={code}>
                          {businessRoleNames[code]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {flexible && view.managerOptions && <ManagerFields available={view.managerOptions}
                    value={personal} onChange={setPersonal} disabled={blocked || Boolean(intent)}/>}
                  {!flexible && packagePermissions.length > 0 && (
                    <section>
                      <h2>Полномочия назначения</h2>
                      <ul>
                        {packagePermissions.map(({ code, label }) => <li key={code}>{label}</li>)}
                      </ul>
                    </section>
                  )}
                  {role === 'NETWORK_MANAGER' && otherClubs.length > 0 && (
                    <fieldset disabled={blocked || Boolean(intent)}>
                      <legend>Дополнительные заведения</legend>
                      {otherClubs.map((club) => (
                        <label className="ob-checkbox" key={club.id}>
                          <input
                            type="checkbox"
                            checked={extraClubIds.includes(club.id)}
                            onChange={(event) =>
                              setExtraClubIds(
                                event.target.checked
                                  ? [...extraClubIds, club.id]
                                  : extraClubIds.filter(
                                      (value) => value !== club.id,
                                    ),
                              )
                            }
                          />
                          {club.name}
                        </label>
                      ))}
                    </fieldset>
                  )}
                  {flexible && <EffectiveActions actions={personal.actions} />}
                  <button
                    className="po-primary"
                    disabled={
                      blocked ||
                      Boolean(intent) ||
                      !label.trim() ||
                      !view.roles.includes(role)
                    }
                  >
                    Создать приглашение
                  </button>
                </form>
              )}
              {receiptId && !issuedInvitation && (
                <p>Ссылка больше недоступна. Вернитесь к списку, чтобы проверить приглашение.</p>
              )}
              {receiptId && issuedInvitation &&
                (issued?.id === receiptId && issued?.link ? (
                  <InvitationDelivery
                    key={issuedInvitation.id}
                    prefix="cm"
                    label={team ? "Ссылка для сотрудника" : "Ссылка для управляющего"}
                    link={issued.link}
                    recipient={issuedInvitation.recipientLabel}
                    role={[invitationRole(issuedInvitation), issuedInvitation.positionTitle].filter(Boolean).join(" · ")}
                    scope={invitationScope(issuedInvitation)}
                    expiresAt={issuedInvitation.expiresAt}
                  />
                ) : (
                  <p>
                    Приглашение создано. Если ссылка потеряна, отзовите
                    приглашение и создайте новое.
                  </p>
                ))}
            </section>
          ) : (
            <>
              {!currentStaff && view.canWrite && view.roles.length > 0 && (
                <button
                  className="po-primary"
                  disabled={blocked || Boolean(intent)}
                  onClick={openInvite}
                >
                  {team ? 'Пригласить сотрудника' : 'Пригласить управляющего'}
                </button>
              )}
              {!currentStaff && <nav className="ob-team-tabs" aria-label="Разделы команды">
                <button type="button" className="ob-button" aria-label={'Сотрудники · ' + (view.assignments.length + (view.legacyAssignments?.length ?? 0))} aria-pressed={panel === 'active'} disabled={Boolean(intent)} onClick={() => setPanel('active')}>
                  <span>Сотрудники</span><small>{view.assignments.length + (view.legacyAssignments?.length ?? 0)}</small>
                </button>
                <button type="button" className="ob-button" aria-label={'Приглашения · ' + view.invitations.length} aria-pressed={panel === 'invitations'} disabled={Boolean(intent)} onClick={() => setPanel('invitations')}>
                  <span>Приглашения</span><small>{view.invitations.length}</small>
                </button>
                <button type="button" className="ob-button" aria-label={'Отозваны · ' + history.length} aria-pressed={panel === 'history'} disabled={Boolean(intent)} onClick={() => setPanel('history')}>
                  <span>Отозваны</span><small>{history.length}</small>
                </button>
              </nav>}
              {!currentStaff && panel === 'invitations' && (
              <section className="ob-section">
                <h2>Приглашения</h2>
                {view.invitations.length === 0 && (
                  <p>Приглашений пока нет.</p>
                )}
                {view.invitations.map((item) => (
                  <article key={item.id} className="po-card ob-card">
                    <h3>{item.recipientLabel}</h3>
                    <p>
                      {invitationRole(item)}{item.positionTitle && ' · ' + item.positionTitle} ·{' '}
                      {invitationLabels[item.status]}
                    </p>
                    {sources.includes(item.role) && item.permissions && <details>
                      <summary>Полномочия в приглашении</summary>
                      <EffectiveActions actions={item.permissions} />
                    </details>}
                    {item.candidate && (
                      <p>
                        Telegram:{' '}
                        {item.candidate.displayName ||
                          item.candidate.username ||
                          item.candidate.telegramUserId}{' '}
                        · ID {item.candidate.telegramUserId}
                      </p>
                    )}
                    {item.availableActions.includes('confirm') && (
                      <button
                        className="ob-button"
                        disabled={blocked || Boolean(intent)}
                        onClick={() => begin(item, 'confirm')}
                      >
                        Подтвердить назначение
                      </button>
                    )}
                    {item.availableActions.includes('revoke') && (
                      <button
                        className="ob-button"
                        disabled={blocked || Boolean(intent)}
                        onClick={() => begin(item, 'revoke_invitation')}
                      >
                        Отозвать приглашение
                      </button>
                    )}
                  </article>
                ))}
              </section>
              )}
              {!currentStaff && panel === 'active' && <section className="ob-team-active" aria-label="Действующие сотрудники">
                {!view.assignments.length && !view.legacyAssignments?.length && (
                  <p>{team ? 'Сотрудники пока не назначены.' : 'Управляющие пока не назначены.'}</p>
                )}
                <ul className="ob-team-list">
                  {view.assignments.map((item) => {
                    const additional = (item.delegations?.length ?? 0) + (item.supportPermissions?.length ?? 0) + (item.guestPermissions?.length ?? 0);
                    return <li key={item.id}><button className="ob-team-row" type="button" onClick={() => setSelected({ id: item.id, legacy: false })}>
                      <strong>{staffName(item)}</strong>
                      <span>{staffRole(item.role)}{item.positionTitle ? ' · ' + item.positionTitle :
                        additional > 0 ? ' · Доп. права: ' + additional : ''}</span>
                    </button></li>;
                  })}
                  {view.legacyAssignments?.map((item) => (
                    <li key={'legacy-' + item.id}><button className="ob-team-row" type="button" onClick={() => setSelected({ id: item.id, legacy: true })}>
                      <strong>{staffName(item)}</strong>
                      <span>{staffRole(item.role)} · прежнее назначение</span>
                    </button></li>
                  ))}
                </ul>
              </section>}
              {!currentStaff && panel === 'history' && <section className="ob-section">
                <h2>Отозванные назначения</h2>
                {!history.length && <p>Отозванных назначений пока нет.</p>}
                <ul className="ob-team-list">
                  {history.map((item) => <li key={item.id} className="ob-team-row">
                    <strong>{staffName(item)}</strong>
                    <span>{staffRole(item.role)} · {new Intl.DateTimeFormat('ru-RU').format(new Date(item.revokedAt))}</span>
                  </li>)}
                </ul>
              </section>}
              {currentStaff && <section className="po-card ob-card ob-team-detail" aria-label="Карточка сотрудника">
                <StaffIdentity key={currentStaff.id} item={currentStaff} club={view.name} />
                {currentManager?.role==='FLOOR_MANAGER' && !intent && currentManager.canRevoke &&
                  <PromoEditor key={currentManager.id} credential={credential} club={id} assignment={currentManager.id}/>}
                {currentManager && !intent && (<>
                    {currentManager.accessOptions?.length && !view.managerOptions ? <ManagerAccess key={currentManager.id + ':' + view.version}
                      options={currentManager.accessOptions} label={code => accessNames[code]} disabled={blocked}
                      apply={changes => run({
                        action: 'access_set', expectedVersion: view.version, assignmentId: currentManager.id,
                        expectedAssignmentVersion: currentManager.version, changes, confirmed: true,
                      }, () => undefined)} /> : null}
                    {currentManager.accessOptions?.length && view.managerOptions ? <ManagerProfileEditor key={currentManager.id + ':' + view.version}
                      options={currentManager.accessOptions} onDirty={setEditorDirty} positionTitle={currentManager.positionTitle} disabled={blocked}
                      apply={(changes, positionTitle) => run({
                        ...(positionTitle !== undefined ? { positionTitle } : {}),
                        managerSources: currentManager.managerSources,
                        action: 'access_set', expectedVersion: view.version, assignmentId: currentManager.id,
                        expectedAssignmentVersion: currentManager.version, changes, confirmed: true,
                      }, () => undefined)} /> : null}
                    {!currentManager.accessOptions && currentManager.role === 'FLOOR_MANAGER' && currentManager.canRevoke && Boolean(view.delegablePermissions?.length) && (
                      <fieldset disabled={blocked || Boolean(intent)}>
                        <legend>Делегированные настройки</legend>
                        {view.delegablePermissions?.map((permission) => {
                          const grant = currentManager.delegations?.find((value) => value.permission === permission);
                          return (
                            <div className="cm-actions" key={permission}>
                              <button
                                className="ob-button"
                                type="button"
                                onClick={() =>
                                  run({
                                    action: grant ? 'revoke_delegation' : 'delegate',
                                    expectedVersion: view.version,
                                    assignmentId: currentManager.id,
                                    expectedAssignmentVersion: currentManager.version,
                                    confirmed: true,
                                    ...(grant
                                      ? { delegationId: grant.id, expectedDelegationVersion: grant.version }
                                      : { permission }),
                                  }, () => undefined)
                                }
                              >
                                {grant ? 'Отозвать доступ' : 'Выдать доступ'} · {sectionNames[permission]}
                              </button>
                            </div>
                          );
                        })}
                      </fieldset>
                    )}
                    {currentManager.role === 'PROMOTER' && currentManager.canRevoke && [
                      { enabled: view.canDelegatePromoterBooking, permission: 'client.club.promoter.booking', issue: 'Разрешить бронирование', revoke: 'Отозвать право бронирования' },
                      { enabled: view.canDelegatePromoterGuestLists, permission: 'client.club.promoter.guest_lists', issue: 'Разрешить гостевые списки', revoke: 'Отозвать право на гостевые списки' },
                    ].filter(({ enabled }) => enabled).map(({ permission, issue, revoke }) => {
                      const grant = currentManager.delegations?.find((value) => value.permission === permission);
                      return <button key={permission} className="ob-button" type="button" disabled={blocked}
                        onClick={() => run({
                          action: grant ? 'revoke_delegation' : 'delegate',
                          expectedVersion: view.version,
                          assignmentId: currentManager.id,
                          expectedAssignmentVersion: currentManager.version,
                          confirmed: true,
                          ...(grant ? { delegationId: grant.id, expectedDelegationVersion: grant.version } : { permission }),
                        }, () => undefined)}>
                        {grant ? revoke : issue}
                      </button>;
                    })}
                    {currentManager.supportPermissions && !currentManager.accessOptions?.some(option => option.permission === 'support.view') && (
                      <fieldset disabled={blocked || Boolean(intent)}>
                        <legend>Поддержка гостей</legend>
                        {Object.entries(supportNames).map(([permission, label]) => {
                          const enabled = currentManager.supportPermissions?.includes(permission) === true;
                          return <button key={permission} className="ob-button" type="button"
                            onClick={() => run({
                              action: 'support_access', expectedVersion: view.version,
                              assignmentId: currentManager.id, permission, enabled: !enabled,
                            }, () => undefined)}>
                            {enabled ? 'Отозвать' : 'Выдать'} · {label}
                          </button>;
                        })}
                      </fieldset>
                    )}
                    {!currentManager.accessOptions && currentManager.guestPermissions && (
                      <fieldset disabled={blocked || Boolean(intent)}>
                        <legend>Гостевая программа</legend>
                        {Object.entries(guestProgramNames).map(([permission, label]) => {
                          const enabled = currentManager.guestPermissions?.includes(permission) === true;
                          return <button key={permission} className="ob-button" type="button"
                            onClick={() => run({
                              action: 'guest_program_access', expectedVersion: view.version,
                              assignmentId: currentManager.id, permission, enabled: !enabled,
                            }, () => undefined)}>
                            {enabled ? 'Отозвать' : 'Выдать'} · {label}
                          </button>;
                        })}
                      </fieldset>
                    )}
                </>)}
                {currentStaff.canRevoke && !intent && (
                  <button type="button" className="ob-button" disabled={blocked} onClick={() => { if (!editorDirty || leave()) begin(currentStaff, selected?.legacy ? 'revoke_legacy_assignment' : 'revoke_assignment'); }}>
                    {selected?.legacy ? 'Отозвать прежнее назначение' : 'Отозвать назначение'}
                  </button>
                )}
              </section>}
              {intent && (
                <section className="po-card ob-card">
                  <h2>
                    {intent.action === 'confirm'
                      ? 'Подтверждение назначения'
                      : 'Подтверждение отзыва'}
                  </h2>
                  <p>
                    {isAssignment
                      ? assignment ? staffName(assignment) : ''
                      : invitation?.recipientLabel}{' '}
                    · {view.name}
                  </p>
                  {legacyAssignment && (
                    <p>
                      Прежнее назначение · {roleNames[legacyAssignment.role]}
                    </p>
                  )}
                  {managerAssignment && (
                    <p>{businessRoleNames[managerAssignment.role]}</p>
                  )}
                  {intent.action === 'confirm' && invitation && sources.includes(invitation.role) && <>
                    <p>{invitationRole(invitation)}</p>
                    {invitation.permissions && <EffectiveActions actions={invitation.permissions} />}
                  </>}
                  {intent.action === 'confirm' && (
                    <Field label="Код из Telegram получателя">
                      <input
                        inputMode="numeric"
                        maxLength={6}
                        value={input}
                        onChange={(event) => setInput(event.target.value)}
                      />
                    </Field>
                  )}
                  {isAssignment && (
                    <Field label="Причина отзыва">
                      <input
                        maxLength={255}
                        value={input}
                        onChange={(event) => setInput(event.target.value)}
                      />
                    </Field>
                  )}
                  {view.version !== intent.clubVersion && (
                    <p role="alert">
                      Список обновился. Отмените действие и проверьте
                      назначение ещё раз.
                    </p>
                  )}
                  <button
                    className="po-primary"
                    disabled={blocked || !validIntent}
                    onClick={() => {
                      if (blocked || !validIntent) return;
                      run(
                        {
                          action: intent.action,
                          expectedVersion: intent.clubVersion,
                          confirmed: true,
                          ...(isAssignment
                            ? {
                                assignmentId: intent.id,
                                managerSources: managerAssignment?.managerSources,
                                expectedAssignmentVersion: intent.version,
                                reason: input.trim(),
                              }
                            : {
                                invitationId: intent.id,
                                expectedInvitationVersion: intent.version,
                                ...(intent.action === 'confirm'
                                  ? { verificationCode: input }
                                  : {}),
                              }),
                        },
                        () => {
                          resetIntent();
                          if (isAssignment) setSelected(undefined);
                        },
                      );
                    }}
                  >
                    {intent.action === 'confirm'
                      ? 'Назначить управляющего'
                      : 'Подтвердить отзыв'}
                  </button>
                  <button
                    className="ob-button"
                    disabled={command.blocked}
                    onClick={() => {
                      setIntent(undefined);
                      setInput('');
                    }}
                  >
                    Отмена
                  </button>
                </section>
              )}
            </>
          )}
        </>
      )}
      <CommandState command={command} refresh={remote.refresh} />
    </Shell>
  );
}
