import { useEffect } from 'react';
import { CalendarCheck, MessageCircle } from 'lucide-react';
import './StaffNoticeSettings.css';
import { CommandState, RemoteState } from './OnboardingShared';
import { useCommand, useRemote } from './onboarding.hooks';

const categories = {
  BOOKINGS: { title: 'Бронирования', detail: 'Подтверждение, перенос и отмена брони', icon: CalendarCheck },
  SUPPORT: { title: 'Обращения гостей', detail: 'Новые обращения и сообщения в них', icon: MessageCircle },
} as const;
type Preferences = Partial<Record<keyof typeof categories, boolean>>;

export default function StaffNoticeSettings({ credential, clubId, reportPending }: {
  credential: string;
  clubId: string;
  reportPending: (value: boolean) => void;
}) {
  const path = `/api/client/clubs/${clubId}/staff-notices/settings`;
  const remote = useRemote<Preferences>(credential, path);
  const command = useCommand<Preferences>(credential, { onError: remote.refresh });
  const settings = remote.error || remote.stale ? undefined : remote.data;
  useEffect(() => {
    reportPending(command.blocked);
    return () => reportPending(false);
  }, [command.blocked, reportPending]);
  return <section className="po-card ob-card ob-notices" aria-label="Настройки рабочих уведомлений">
    <h2>В личный чат с ботом</h2>
    <p>Только для вас и только в этом клубе. Изменения сохраняются сразу.</p>
    <RemoteState {...remote} />
    {settings && Object.keys(settings).length === 0 && <p>Доступных категорий нет.</p>}
    {settings && (Object.keys(categories) as (keyof Preferences)[]).map((category) => {
      const enabled = settings[category];
      const { title, detail, icon: Icon } = categories[category];
      return typeof enabled !== 'boolean' ? null : <label key={category}>
        <Icon aria-hidden="true" size={20} />
        <span><strong>{title}</strong><small>{detail}</small></span>
        <input type="checkbox" aria-label={title} checked={enabled}
          disabled={command.blocked || remote.loading || remote.revalidating}
          onChange={(event) => command.run(path, { category, enabled: event.target.checked }, remote.refresh)} />
      </label>;
    })}
    <CommandState command={{ ...command, success: command.success && Boolean(settings) }} />
    <p className="ob-notices-note">Доступные категории зависят от ваших прав. Тихие часы гостя на рабочие сообщения не влияют.</p>
  </section>;
}
