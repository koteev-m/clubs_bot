import { useEffect } from 'react';
import { CommandState, RemoteState } from './OnboardingShared';
import { useCommand, useRemote } from './onboarding.hooks';

const categories = {
  BOOKINGS: 'Бронирования',
  SUPPORT: 'Обращения гостей',
} as const;
type Preferences = Partial<Record<keyof typeof categories, boolean>>;

export default function StaffNoticeSettings({ credential, clubId, reportPending }: {
  credential: string;
  clubId: string;
  reportPending: (value: boolean) => void;
}) {
  const path = `/api/client/clubs/${clubId}/staff-notices/settings`;
  const remote = useRemote<Preferences>(credential, path);
  const command = useCommand<Preferences>(credential);
  useEffect(() => {
    reportPending(command.saving);
    return () => reportPending(false);
  }, [command.saving, reportPending]);
  return <section className="ob-card" aria-label="Настройки рабочих уведомлений">
    <p>Выберите, какие события этого клуба получать в личном чате с ботом.</p>
    <RemoteState {...remote} />
    {remote.data && Object.keys(remote.data).length === 0 && <p>Доступных категорий нет.</p>}
    {remote.data && (Object.keys(categories) as (keyof Preferences)[]).map((category) => {
      const enabled = remote.data?.[category];
      return enabled === undefined ? null : <p key={category}>
        <label>
          <input type="checkbox" checked={enabled} disabled={command.blocked || remote.loading || remote.revalidating}
            onChange={(event) => command.run(path, { category, enabled: event.target.checked }, () => remote.refresh())} />
          {' '}{categories[category]}
        </label>
      </p>;
    })}
    <CommandState command={command} />
  </section>;
}
