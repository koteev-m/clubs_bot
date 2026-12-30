import { StaffAvatar, StaffPortrait, useStaffThumbnails } from './StaffPortrait';
import { countLabel } from './countLabel';
import { ManagerAccess, type AccessOption } from './ManagerAccess';
import { EffectiveActions, ManagerFields, ManagerProfileEditor } from './ManagerProfileEditor';
import StaffTasks, { staffTasksPath, type TaskListData } from './StaffTasks';
import { useRemote } from './onboarding.hooks';
import { actionCondition, coveredBy, managerActions } from './managerCapabilities';
import InvitationDelivery, { invitationRole, invitationScope } from './InvitationDelivery';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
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
const assignmentCount = (n: number) => countLabel(n, 'назначение', 'назначения', 'назначений');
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
  privatePortraits?: boolean;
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

type StaffItem = Manager | LegacyAssignment;
type Person = { manager: Manager[]; legacy: LegacyAssignment[] };
function peopleInClub(view?: Managers) {
  const people = new Map<string, Person>();
  function person(item: Assignment) {
    let p = people.get(item.userId);
    if (!p) {
      p = { manager: [], legacy: [] };
      people.set(item.userId, p);
    }
    return p;
  }
  view?.assignments.forEach((item) => person(item).manager.push(item));
  view?.legacyAssignments?.forEach((item) => person(item).legacy.push(item));
  return people;
}
const sourceName = (item: StaffItem) =>
  (
    ({
      FLOOR_MANAGER: 'Менеджер',
      ENTRANCE_MANAGER: 'Вход · прежнее назначение',
      FINANCE_MANAGER: 'Финансы · прежнее назначение',
    }) as Record<string, string>
  )[item.role] ?? staffRole(item.role);

function knownActions(item: StaffItem) {
  if (!isManagerRole(item.role)) return [];
  const m = item as Manager;
  const codes = [
    ...new Set([
      ...(m.permissions ?? []),
      ...(m.supportPermissions ?? []),
      ...(m.guestPermissions ?? []),
      ...(m.delegations ?? []).map((d) => d.permission),
      ...(m.accessOptions ?? []).filter((o) => o.enabled).map((o) => o.permission),
    ]),
  ];
  const names: Record<string, string> = {
    ...operationNames,
    ...managerActions,
    ...promoterDelegationNames,
    ...supportNames,
    ...guestProgramNames,
  };
  return [...new Set([...codes, ...Object.keys(managerActions).filter((c) => coveredBy(c, codes))])]
    .filter((c) => names[c] && !actionCondition(c, codes))
    .map((c) => names[c]);
}

function AssignmentSummary({
  items,
  title,
  exclude = [],
}: {
  items: StaffItem[];
  title: string;
  exclude?: string[];
}) {
  return (
    <section className="mn-permissions">
      <h3>{title}</h3>
      {items.length === 0 && <p>Других видимых назначений нет.</p>}
      {items.map((item) => {
        const actions = knownActions(item).filter((a) => !exclude.includes(a));
        return (
          <div key={item.role + item.id}>
            <b>{sourceName(item)}</b>
            <p>{actions.length ? actions.join(' · ') : 'Отдельные полномочия не подтверждены.'}</p>
          </div>
        );
      })}
    </section>
  );
}
function staffSnapshot(roster: Managers, userId: string) {
  const same = (item: StaffItem) => item.userId === userId;
  return JSON.stringify([
    roster.version,
    roster.assignments.filter(same),
    roster.legacyAssignments?.filter(same),
  ]);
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
  initialPanel?: 'active' | 'invitations' | 'history';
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
  snapshot?:string;
  action:
    | 'confirm'
    | 'revoke_invitation'
    | 'revoke_assignment'
    | 'revoke_legacy_assignment';
};

import { PromoEditor } from './PromoPanel';
export default function ClubManagers({
  inviting,
  receiptId, initialPanel,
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
  const clubTeam =
    team &&
    !view?.roles.includes('CLUB_MANAGER') &&
    [...(view?.assignments ?? []), ...(view?.legacyAssignments ?? [])].every((item) => Boolean(item.userId));
  const people = useMemo(() => peopleInClub(view), [view]);
  const [personId, setPersonId] = useState<string>();
  const [taskPerson, setTaskPerson] = useState<string>();
  const person = clubTeam && personId ? people.get(personId) : undefined;
  const visibleAssignments = person
    ? (roster?.assignments.filter(m => m.userId === personId).length ?? 0) + person.legacy.length
    : 0;

  const [personal, setPersonal] = useState({ title: '', actions: [] as string[] });
  const flexible = role === 'FLOOR_MANAGER' && Boolean(view?.managerOptions?.length);
  const packagePermissions = permissionList(view?.rolePermissions?.[role]);
  const [intent, setIntent] = useState<Intent>();
  const [panel, setPanel] = useState<'active' | 'invitations' | 'history'>(initialPanel ?? 'active');
  const [selected, setSelected] = useState<{ id: string; legacy: boolean }>();
  const [confirming,setConfirming]=useState(false);
  const [verified,setVerified]=useState<string>();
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
      setConfirming(false);
      setLabel('');
      setPersonal({ title: '', actions: [] });
      setSelected(undefined);
      setPersonId(undefined);setTaskPerson(undefined);setVerified(undefined);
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
  const combined = person && [...person.manager, ...person.legacy];
  const showingPerson = Boolean(person && !currentStaff);
  const itemCount = clubTeam
    ? people.size
    : (view?.assignments.length ?? 0) + (view?.legacyAssignments?.length ?? 0);
  const visibleUser = currentStaff ?? combined?.[0];
  const personPhoto = currentManager?.id ?? (!currentStaff && person ? person.manager[0]?.id : undefined);
  const [photoDenied, setPhotoDenied] = useState(false);
  const invalidatePhotos = useCallback(() => setPhotoDenied(true), []);
  useLayoutEffect(() => setPhotoDenied(false), [id, credential, personPhoto, view?.version]);
  // A rejected portrait invalidates the entire previous batch. Returning to
  // the roster after the rejection must first establish fresh access.
  const photos = useStaffThumbnails(credential,id,view?.privatePortraits && !denied && !inviting &&
    !taskPerson && !intent && !photoDenied && !remote.error && !remote.stale && !remote.revalidating && panel==='active' ?
      view.version : undefined);
  const portrait = visibleUser && <StaffPortrait name={staffName(visibleUser)} identity={visibleUser}
    club={id} credential={credential} assignment={personPhoto} onUnavailable={invalidatePhotos}
    version={personPhoto ? photos?.[personPhoto]?.version : undefined} />;
  function labelStaff(item:Assignment) {
    const extra = item.username ? '@'+item.username : item.displayName;
    return <>
      <StaffAvatar name={staffName(item)} bytes={photos?.[item.id]?.image}/>
      <strong>{staffName(item)}{extra && staffName(item)!==extra && <small> · {extra}</small>}</strong>
    </>;
  }
  const taskList = useRemote<TaskListData>(
    credential,
    clubTeam && visibleUser && !intent && !taskPerson ? staffTasksPath(id) : null,
  );
  useEffect(() => {
    if (taskPerson && view && !remote.stale && taskPerson !== visibleUser?.userId) setTaskPerson(undefined);
  }, [taskPerson, view, remote.stale, visibleUser?.userId]);
  const recipients = taskList.data?.recipients?.filter((r) => r.id === visibleUser?.userId);
  const taskButton =
    visibleUser && recipients?.length && !taskList.stale ? (
      <button
        type="button"
        className="ob-button po-primary"
        disabled={blocked}
        onClick={() => {
          if (!editorDirty || leave()) setTaskPerson(visibleUser.userId);
        }}
      >
        Поставить поручение
      </button>
    ) : null;
  const currentSnapshot = roster && currentStaff ? staffSnapshot(roster, currentStaff.userId) : undefined;
  const [editBasis, setEditBasis] = useState<string>();
  const changed = Boolean(
    (editorDirty && editBasis && editBasis !== currentSnapshot) ||
      (verified &&
        (verified !== currentSnapshot ||
          (command.error instanceof OnboardingError && command.error.status === 409))),
  );
  useEffect(() => {
    if (!editorDirty && currentSnapshot) setEditBasis(currentSnapshot);
  }, [currentSnapshot, editorDirty]);
  const personSources = roster?.assignments.filter((item) => item.userId === currentStaff?.userId) ?? [];
  const touched: StaffItem[] = currentLegacy
    ? [currentLegacy]
    : personSources.filter((item) =>
        currentManager?.managerSources
          ? Object.hasOwn(currentManager.managerSources, item.id)
          : currentManager?.id === item.id,
      );
  const kept = [
    ...personSources,
    ...(roster?.legacyAssignments ?? []).filter((m) => m.userId === currentStaff?.userId),
  ].filter((item) => !touched.includes(item));
  const groupLabel = currentManager?.managerSources
    ? 'Отозвать ' + assignmentCount(touched.length) + ' менеджера'
    : currentManager?.role === 'PROMOTER'
      ? 'Отозвать назначение промоутера'
      : 'Отозвать назначение';
  const retained = (
    <>
      <AssignmentSummary items={kept} title={!kept.length ? 'Другие назначения' : kept.length === 1 ? 'Сохранится другое назначение' : 'Сохранятся другие назначения'} />
      <p className="ma-note">
        Показаны только доступные вам назначения этого клуба. Поручения автоматически не переносятся.
      </p>
    </>
  );
  function openAssignment(item: StaffItem, legacy: boolean) {
    if (!command.blocked) command.reset();
    setEditBasis(roster ? staffSnapshot(roster, item.userId) : undefined);
    setVerified(undefined);
    setSelected({ id: item.id, legacy });
  }

  const history = [...(view?.revokedAssignments ?? []), ...(view?.revokedLegacyAssignments ?? [])]
    .sort((a, b) => b.revokedAt.localeCompare(a.revokedAt));
  function resetIntent() {
    setConfirming(false);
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
  const checkRevoke = Boolean(isAssignment && intent?.snapshot);
  const previewRevoke = checkRevoke && !confirming;
  const stopped =
    checkRevoke &&
    (intent?.snapshot !== currentSnapshot ||
      !assignment?.canRevoke ||
      (command.error instanceof OnboardingError && command.error.status === 409));
  const changedAfterUnknown = stopped && command.unknown && Boolean(view) && !denied;
  const reopen = () => {
    if (remote.loading || remote.revalidating || remote.error || command.saving) return;
    if (command.unknown && (!changedAfterUnknown || !command.acknowledgeUnknown())) return;
    resetIntent();
    setVerified(undefined);
    setSelected(undefined);
    setPersonId(assignment?.userId);
    command.reset();
    remote.revalidate();
  };

  const validIntent =
    view &&
    intent &&
    intent.clubVersion === view.version &&
    (!intent.snapshot || (currentSnapshot===intent.snapshot && !(command.error instanceof OnboardingError && command.error.status===409))) &&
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
      if (clubTeam && currentStaff) {
        requestAnimationFrame(() => document.querySelector('.mn-revoke')?.closest('main')?.scrollTo?.(0, 0));
      }
      setRefused(false);
      setInput('');
      if(clubTeam && currentStaff)remote.revalidate();
      setConfirming(false);
      setIntent({
        snapshot:clubTeam && currentStaff?currentSnapshot:undefined,
        id: item.id,
        version: item.version,
        clubVersion: view.version,
        action,
      });
    }
  };
  if(taskPerson && taskPerson===visibleUser?.userId && !denied && clubTeam && view)
    return <StaffTasks key={taskPerson} credential={credential} club={id} name={view.name} recipientId={taskPerson} employeeName={staffName(visibleUser)} checkingEmployee={remote.stale || remote.revalidating} initialView="create"
      leave={()=>{setTaskPerson(undefined);remote.revalidate()}} reportDirty={reportDirty} reportPending={reportPending}/>;
  return (
    <Shell
      title={
        inviting
          ? team ? 'Пригласить сотрудника' : 'Пригласить управляющего'
          : receiptId
            ? team ? 'Приглашение в команду' : 'Приглашение управляющего'
            : visibleUser ? 'Карточка сотрудника' : team ? 'Команда клуба' : 'Управляющие'
      }
      subtitle={currentStaff ? undefined : view?.name}
      back={() => {
        if (command.blocked && !denied) return;
        if (intent && !denied) { if(confirming && !stopped)setConfirming(false);else resetIntent(); return; }
        if (currentStaff && !denied) { if (leave()) {setSelected(undefined);setVerified(undefined)} return; }
        if (showingPerson && !denied) {setPersonId(undefined);return}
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
                  {role === 'NETWORK_MANAGER' && <p className="po-notice">
                    Управляющий сети сможет настраивать выбранные заведения, читать их операционные и финансовые отчёты,
                    назначать и отзывать управляющих этих клубов. Владельцем бизнеса остаётесь вы.
                  </p>}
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
              {!currentStaff && !showingPerson && view.canWrite && view.roles.length > 0 && (
                <button
                  className="po-primary"
                  disabled={blocked || Boolean(intent)}
                  onClick={openInvite}
                >
                  {team ? 'Пригласить сотрудника' : 'Пригласить управляющего'}
                </button>
              )}
              {!currentStaff && !showingPerson && <nav className="ob-team-tabs" aria-label="Разделы команды">
                <button type="button" className="ob-button" aria-label={'Сотрудники · ' + itemCount} aria-pressed={panel === 'active'} disabled={Boolean(intent)} onClick={() => setPanel('active')}>
                  <span>Сотрудники</span><small>{itemCount}</small>
                </button>
                <button type="button" className="ob-button" aria-label={'Приглашения · ' + view.invitations.length} aria-pressed={panel === 'invitations'} disabled={Boolean(intent)} onClick={() => setPanel('invitations')}>
                  <span>Приглашения</span><small>{view.invitations.length}</small>
                </button>
                <button type="button" className="ob-button" aria-label={'Отозваны · ' + history.length} aria-pressed={panel === 'history'} disabled={Boolean(intent)} onClick={() => setPanel('history')}>
                  <span>Отозваны</span><small>{history.length}</small>
                </button>
              </nav>}
              {!currentStaff && !showingPerson && panel === 'invitations' && (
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
                        {item.candidate.displayName || (!item.candidate.username && 'Имя не указано')}
                        {item.candidate.username && (item.candidate.displayName ? ' · @' : '@') + item.candidate.username}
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
              {!currentStaff && !showingPerson && panel === 'active' && <section className={clubTeam?'ob-team-active mn-team':'ob-team-active'} aria-label="Действующие сотрудники">
                {!view.assignments.length && !view.legacyAssignments?.length && (
                  <p>{team ? 'Сотрудники пока не назначены.' : 'Управляющие пока не назначены.'}</p>
                )}
                <ul className="ob-team-list">
                  {clubTeam ? Array.from(people.entries()).map(([userId,p])=>{
                    const items=[...p.manager,...p.legacy], first=items[0];
                    return <li key={userId}><button type="button" className="ob-team-row sc-row" onClick={()=>{
                      if(items.length===1)openAssignment(first,!p.manager.length);else setPersonId(userId);
                    }}>{labelStaff(first)}<span>{items.map(item=>item.positionTitle||sourceName(item)).join(' · ')}</span></button></li>;
                  }):view.assignments.map((item) => {
                    const additional = (item.delegations?.length ?? 0) + (item.supportPermissions?.length ?? 0) + (item.guestPermissions?.length ?? 0);
                    return <li key={item.id}><button className="ob-team-row sc-row" type="button" onClick={() => setSelected({ id: item.id, legacy: false })}>
                      {labelStaff(item)}
                      <span>{staffRole(item.role)}{item.positionTitle ? ' · ' + item.positionTitle :
                        additional > 0 ? ' · Доп. права: ' + additional : ''}</span>
                    </button></li>;
                  })}
                  {!clubTeam && view.legacyAssignments?.map((item) => (
                    <li key={'legacy-' + item.id}><button className="ob-team-row" type="button" onClick={() => setSelected({ id: item.id, legacy: true })}>
                      <strong>{staffName(item)}</strong>
                      <span>{staffRole(item.role)} · прежнее назначение</span>
                    </button></li>
                  ))}
                </ul>
              </section>}
              {!currentStaff && !showingPerson && panel === 'history' && <section className="ob-section">
                <h2>Отозванные назначения</h2>
                {!history.length && <p>Отозванных назначений пока нет.</p>}
                <ul className="ob-team-list">
                  {history.map((item) => <li key={item.id} className="ob-team-row">
                    <strong>{staffName(item)}</strong>
                    <span>{staffRole(item.role)} · {new Intl.DateTimeFormat('ru-RU').format(new Date(item.revokedAt))}</span>
                  </li>)}
                </ul>
              </section>}
              {showingPerson && person && combined && <section className="mn-person" aria-label="Карточка сотрудника">
                {portrait}
                <p>Видимые назначения в клубе · {visibleAssignments}</p>
                {taskButton}
                {combined.map((item,index)=>{
                  const legacy=index>=person.manager.length;
                  const group=(item as Manager).managerSources;
                  const items=group?roster?.assignments.filter(a=>Object.hasOwn(group,a.id))??[]:[item];
                  return <article key={item.role+item.id} className="ob-card po-card">
                    <h2>{item.positionTitle||sourceName(item)}</h2>
                    <button type="button" className="ob-button" onClick={()=>openAssignment(item,legacy)}>{'Открыть · '+sourceName(item)}</button>
                    <AssignmentSummary items={items} title="Известные полномочия"/>
                  </article>;
                })}
                <p className="ma-note">Назначения этого клуба изменяются отдельно. Показаны доступные вам данные.</p>
              </section>}
              {currentStaff && !intent && <section className={'po-card ob-card ob-team-detail'+(clubTeam?' mn-detail':'')} aria-label="Карточка сотрудника">
                {portrait}
                <StaffIdentity key={currentStaff.id} item={currentStaff} club={view.name} />
                {clubTeam && !person && taskButton}
                {clubTeam && <details><summary>Действующие назначения и полномочия</summary>
                  <AssignmentSummary items={touched} title="Выбранное назначение"/>{retained}
                </details>}
                {currentManager?.role==='FLOOR_MANAGER' && !intent && currentManager.canRevoke &&
                  <PromoEditor key={'promo-'+currentManager.id} credential={credential} club={id} assignment={currentManager.id}/>}
                {currentManager && !intent && (<>
                    {currentManager.accessOptions?.length && !view.managerOptions ? <ManagerAccess key={currentManager.id + ':' + view.version}
                      options={currentManager.accessOptions} label={code => accessNames[code]} disabled={blocked}
                      apply={changes => run({
                        action: 'access_set', expectedVersion: view.version, assignmentId: currentManager.id,
                        expectedAssignmentVersion: currentManager.version, changes, confirmed: true,
                      }, () => undefined)} /> : null}
                    {currentManager.accessOptions?.length && view.managerOptions ? <ManagerProfileEditor key={currentManager.id + ':' + (editorDirty?editBasis:currentSnapshot)}
                      options={currentManager.accessOptions} onDirty={setEditorDirty} positionTitle={currentManager.positionTitle} disabled={blocked || changed}
                      verify={clubTeam?()=>{setVerified(currentSnapshot);remote.revalidate()}:undefined}
                      remaining={clubTeam?retained:undefined}
                      apply={(changes, positionTitle) => run({
                        ...(positionTitle !== undefined ? { positionTitle } : {}),
                        managerSources: currentManager.managerSources,
                        action: 'access_set', expectedVersion: view.version, assignmentId: currentManager.id,
                        expectedAssignmentVersion: currentManager.version, changes, confirmed: true,
                      }, () => {setVerified(undefined);setEditorDirty(false)})} /> : null}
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
                {changed && <p role="alert">Назначения изменились. Вернитесь в список и проверьте актуальные полномочия.</p>}
                {currentStaff.canRevoke && !intent && !changed && (
                  <button type="button" className="ob-button" disabled={blocked} onClick={() => { if (!editorDirty || leave()) begin(currentStaff, selected?.legacy ? 'revoke_legacy_assignment' : 'revoke_assignment'); }}>
                    {selected?.legacy ? 'Отозвать прежнее назначение' : clubTeam?groupLabel:'Отозвать назначение'}
                  </button>
                )}
              </section>}
              {stopped && <section className="po-card ob-card mn-revoke">
                <h2>{changedAfterUnknown ? 'Результат отзыва неизвестен' : 'Отзыв остановлен'}</h2>
                <p role="alert">
                  {changedAfterUnknown
                    ? 'Ответ не получен. Назначения уже изменились. Проверьте их заново без повтора отзыва.'
                    : 'Список обновился. Проверьте состав назначений и полномочия ещё раз.'}
                </p>
                <button type="button" className="po-primary"
                  disabled={remote.loading || remote.revalidating || Boolean(remote.error) || command.saving}
                  onClick={reopen}>
                  {assignment?'Заново открыть карточку':'К списку сотрудников'}
                </button>
              </section>}
              {intent && !stopped && (
                <section className={'po-card ob-card'+(isAssignment && clubTeam?' mn-revoke':'')}>
                  <h2>
                    {intent.action === 'confirm'
                      ? 'Подтверждение назначения'
                      : 'Подтверждение отзыва'}
                  </h2>
                  {!confirming && <p>
                    {isAssignment
                      ? assignment ? staffName(assignment) : ''
                      : invitation?.recipientLabel}{' '}
                    · {view.name}
                  </p>}
                  {legacyAssignment && (
                    <p>
                      Прежнее назначение · {roleNames[legacyAssignment.role]}
                    </p>
                  )}
                  {managerAssignment && !checkRevoke && (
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
                  {previewRevoke && currentStaff && <>
                    <AssignmentSummary items={touched} exclude={kept.flatMap(knownActions)} title="Прекращаемые полномочия"/>
                    {retained}
                  </>}
                  {previewRevoke && <p className="ma-note">Перед подтверждением ещё раз проверим состав и версии назначений.</p>}
                  {isAssignment && !confirming && <Field label="Причина отзыва">
                    {checkRevoke?<textarea rows={2} maxLength={255} value={input} onChange={event=>setInput(event.target.value)}/>:
                      <input maxLength={255} value={input} onChange={event=>setInput(event.target.value)}/>}
                  </Field>}
                  {checkRevoke && confirming && currentStaff && <>
                    <div className="mn-revoke-summary">
                      <strong>{touched.length === 1 ? 'Прекратится' : 'Прекратятся'} · {touched.map(sourceName).join(' + ')}</strong>
                      <p>{kept.length?(kept.length === 1 ? 'Останется · ' : 'Останутся · ')+kept.map(sourceName).join(', '):'Других видимых назначений нет.'}</p>
                      <small>Только известные назначения. Поручения не переносятся.</small>
                    </div>
                    <p className="mn-reason">Причина · {input}</p>
                    {remote.revalidating && <p role="status">Сверяем назначения и версии…</p>}
                    <strong className="mn-confirm">{staffName(currentStaff)} · {view.name}</strong>
                  </>}
                  {view.version !== intent.clubVersion && (
                    <p role="alert">
                      Список обновился. Отмените действие и проверьте
                      назначение ещё раз.
                    </p>
                  )}
                  <button
                    className={checkRevoke && confirming?'ob-button ob-danger':'po-primary'}
                    disabled={blocked || !validIntent}
                    onClick={() => {
                      if (blocked || !validIntent) return;
                      if(previewRevoke){
                        setConfirming(true);
                        remote.revalidate();
                        requestAnimationFrame(()=>document.querySelector('.mn-revoke')?.scrollIntoView?.({block:'start'}));
                        return;
                      }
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
                      : previewRevoke?'Проверить отзыв':checkRevoke ? groupLabel : 'Подтвердить отзыв'}
                  </button>
                  <button
                    className="ob-button"
                    disabled={command.blocked}
                    onClick={() => {
                      resetIntent();
                    }}
                  >
                    {checkRevoke && confirming?'Вернуться без изменений':'Отмена'}
                  </button>
                </section>
              )}
            </>
          )}
        </>
      )}
      {!changedAfterUnknown && <CommandState command={command} refresh={remote.refresh} />}
    </Shell>
  );
}
