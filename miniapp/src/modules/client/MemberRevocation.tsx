import { useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { DecisionDialog } from '../../shared/ui/DecisionDialog';
import { errorMessage, OnboardingError, onboardingRequest } from './onboarding.api';
import type { useCommand } from './onboarding.hooks';
import type { ClientDetail, Membership } from './onboarding.types';

type Target = Pick<Membership, 'userId' | 'telegramUserId'>;
type Scope = NonNullable<ReturnType<typeof revocationScope>>;

// A membership version does not cover owner confirmation or the list of bound clubs.
// Compare the facts about this account, independent of ordering and unrelated members.
export function revocationScope(client: ClientDetail, clientId: string, target: Target) {
  const matches = client.members.filter(m => m.userId === target.userId);
  const member = matches[0];
  if (client.id !== clientId || client.archived || matches.length !== 1 || !member.active ||
    member.telegramUserId !== target.telegramUserId || !member.version) return;
  const owner = member.businessOwner;
  const clubNames = new Map(client.clubs.map(c => [c.id, c.name]));
  const confirmed = owner === true ? member.businessClubIds : undefined;
  const grants = member.clubGrants.filter(g => g.active);
  const ids = new Set([...(confirmed ?? []), ...grants.map(g => g.clubId)]);
  return {
    clientId, organization: client.name, active: client.active, clientVersion: client.version,
    userId: member.userId, telegramUserId: member.telegramUserId, name: member.displayName,
    username: member.username, version: member.version, owner,
    permissions: [...member.permissions].sort(),
    confirmedKnown: confirmed !== undefined,
    clubs: [...ids].sort().map(id => ({
      id, name: clubNames.get(id) || grants.find(g => g.clubId === id)?.clubName,
      owned: confirmed?.includes(id) === true,
      permissions: grants.filter(g => g.clubId === id).map(g => g.permission).sort(),
    })),
  };
}

function Account({ scope }: { scope: Scope }) {
  return <div className="po-revoke-account">
    <h3>{scope.name || (scope.username && '@' + scope.username) || 'Пользователь Telegram'}</h3>
    <p className="po-muted">Telegram ID {scope.telegramUserId}</p>
  </div>;
}

function Consequences({ scope, labels }: { scope: Scope; labels: Record<string, string> }) {
  const applications = scope.permissions.includes('client.application.manage');
  return <div className="po-revoke">
    <p>{scope.owner === true ? 'Владелец бизнеса' : 'Участник организации'} · «{scope.organization}»</p>
    {scope.owner === true && <div className="po-revoke-warning">
      <AlertTriangle size={19} aria-hidden="true" />
      <strong>Организация останется без активного владельца бизнеса.</strong>
      <p>Для возврата восстановите членство. Затем отдельно подтвердите этот же аккаунт как владельца бизнеса.</p>
    </div>}
    <div>
      <h4>Что прекратится</h4>
      <p>Доступ к организации{scope.owner === true && ', право создавать клубы'}
        {applications && ' и управление заявками'}.</p>
      {!applications && <p className="po-muted">Право управления заявками не указано.</p>}
      {scope.clubs.length > 0 && <ul>{scope.clubs.map(club =>
        <li key={club.id}><strong>{club.name || 'Клуб № ' + club.id}</strong>
          {' · '}{[...(club.owned ? ['права владельца'] : []),
            ...club.permissions.map(permission => labels[permission] ?? permission)].join(', ')}</li>)}</ul>}
      {scope.owner == null && <p>Статус владения неизвестен.</p>}
      {scope.owner === true && !scope.confirmedKnown && <p>Список подтверждённых клубов недоступен.</p>}
      {scope.owner !== true && !scope.clubs.length && <p className="po-muted">
        В карточке организации не указаны клубы и должность сотрудника.
      </p>}
      <p className="po-muted">Список прав может быть неполным. Назначения этого человека и зависимые от них права прекратятся. Самостоятельные назначения других сотрудников сохранятся.</p>
    </div>
    <p>Организация, данные клубов, заявки и история сохранятся.</p>
  </div>;
}

type Review = { scope?: Scope; checking?: boolean; changed?: boolean; notice?: string };

export function useMemberRevocation(
  credential: string, clientId: string, command: ReturnType<typeof useCommand<Membership>>,
  refresh: () => void, labels: Record<string, string>, available: boolean,
) {
  const [review, setReview] = useState<Review>();
  const reading = useRef<AbortController>();
  const path = '/api/platform/onboarding/clients/' + clientId;
  const conflict = command.error instanceof OnboardingError && command.error.code === 'version_conflict';
  useLayoutEffect(() => {
    setReview(undefined);
    return () => {
      reading.current?.abort();
      reading.current = undefined;
    };
  }, [clientId, credential]);
  useLayoutEffect(() => {
    if (!conflict) return;
    // Discard the approved scope. The server may have observed ownership changing
    // between the last read and the write, even at the same membership version.
    setReview({ notice: 'Запись уже изменена. Проверьте права в карточке и начните заново.' });
    refresh();
  }, [conflict, refresh]);
  useLayoutEffect(() => {
    if (available || command.blocked || conflict) return;
    reading.current?.abort();
    reading.current = undefined;
    setReview(undefined);
  }, [available, command.blocked, conflict]);

  const close = () => {
    if (command.saving) return;
    reading.current?.abort();
    reading.current = undefined;
    setReview(undefined);
    // A lost response is resolved by reading the current membership. Never send
    // a blind retry after a change of ownership under the same version.
    if (command.unknown) command.acknowledgeUnknown();
    if (!conflict && (review?.notice || review?.changed || command.error || command.unknown)) refresh();
    command.reset();
  };

  async function check(target: Target, approved?: Scope) {
    if (!available || reading.current || command.blocked || document.hidden) return;
    const controller = new AbortController();
    reading.current = controller;
    setReview({ scope: approved, checking: true });
    try {
      const detail = await onboardingRequest<ClientDetail>(credential, path, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const scope = revocationScope(detail, clientId, target);
      if (!scope || document.hidden) {
        setReview({ notice: 'Доступ или аккаунт изменился. Обновите карточку организации.' });
      } else if (typeof scope.owner !== 'boolean') {
        setReview({ notice: 'Не удалось проверить статус владения. Обновите карточку организации.' });
      } else if (!approved) {
        setReview({ scope });
      } else if (JSON.stringify(scope) !== JSON.stringify(approved)) {
        setReview({ scope, changed: true });
      } else {
        setReview({ scope });
        command.run(path + '/members/' + scope.userId + '/revoke',
          { userId: scope.userId, expectedVersion: scope.version, expectedBusinessOwner: scope.owner },
          () => { setReview(undefined); refresh(); });
      }
    } catch (error) {
      if (!controller.signal.aborted) setReview({ notice: errorMessage(error) });
    } finally {
      if (reading.current === controller) reading.current = undefined;
    }
  }

  const scope = review?.scope;
  const notice = command.unknown ? 'Ответ не получен. Проверьте текущий доступ перед новой операцией.'
    : review?.notice ?? (command.error ? errorMessage(command.error) : undefined);
  const closeLabel = conflict ? 'К карточке' : command.unknown ? 'Проверить состояние'
    : notice || review?.changed ? 'Обновить карточку' : 'Отмена';
  const dialog = review && <DecisionDialog key={review.changed ? 'changed' : 'review'}
    title={conflict ? 'Отзыв не выполнен' : 'Отозвать доступ?'} subject={scope && !notice && <Account scope={scope} />}
    onBack={command.saving ? undefined : close}>
    {notice ? <p role="alert">{notice}</p> : <>
      {review.changed && <p className="po-changed" role="alert">
        Сведения изменились. Отзыв не выполнен. Проверьте обновлённую карточку и начните заново.
      </p>}
      {scope && <Consequences scope={scope} labels={labels} />}
      {review.checking && <p role="status">Проверяем доступ…</p>}
      {command.saving && <p role="status">Отзываем доступ…</p>}
    </>}
    <div className="nc-decision-actions">
      <button type="button" className="nc-keep" disabled={command.saving} onClick={close}>
        {closeLabel}
      </button>
      {scope && !notice && !review.changed && <button type="button" className="nc-remove"
        disabled={command.blocked || review.checking} onClick={() => void check(scope, scope)}>
        Подтвердить отзыв доступа
      </button>}
    </div>
  </DecisionDialog>;
  return { dialog, back: review ? close : undefined, open: (member: Membership) => void check(member) };
}
