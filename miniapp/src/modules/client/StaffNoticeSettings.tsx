import { useEffect } from 'react';
import { CalendarCheck, MessageCircle, Armchair, Clock3, FileText, ListChecks } from 'lucide-react';
import './StaffNoticeSettings.css';
import { CommandState, RemoteState } from './OnboardingShared';
import { useCommand, useRemote } from './onboarding.hooks';

const categories = {
  BOOKINGS: { title: 'Бронирования', detail: 'Новые брони, изменения и отмены', icon: CalendarCheck },
  TABLES: { title: 'Гости и столы', detail: 'Посадка, приход с опозданием и освобождение стола', icon: Armchair },
  SUPPORT: { title: 'Обращения гостей', detail: 'Новые обращения и сообщения в них', icon: MessageCircle },
  SHIFTS: { title: 'Смены', detail: 'Открытие и закрытие смены', icon: Clock3 },
  REPORTS: { title: 'Финансовые отчёты', detail: 'Итоги закрытой смены без сумм в чате', icon: FileText },
  TASKS: { title: 'Новые поручения', detail: 'Задачи, назначенные вам', icon: ListChecks },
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
  const topics = (Object.keys(categories) as (keyof Preferences)[]).filter(key => typeof settings?.[key] === 'boolean');
  useEffect(() => {
    reportPending(command.blocked);
    return () => reportPending(false);
  }, [command.blocked, reportPending]);
  return <section className="po-card ob-card ob-notices" aria-label="Настройки рабочих уведомлений">
    <div className="ob-notices-heading">
      <h2>В личный чат с ботом</h2>
      {settings && topics.length > 0 && <span role="status">Включено {topics.filter(key => settings[key]).length} из {topics.length}</span>}
    </div>
    <p>Только для вас и только в этом клубе. Изменения сохраняются сразу.</p>
    <RemoteState {...remote} />
    {settings && topics.length === 0 && <p>Доступных категорий нет.</p>}
    {settings && topics.map((category) => {
      const enabled = settings[category];
      const { title, detail, icon: Icon } = categories[category];
      return typeof enabled !== 'boolean' ? null : <label key={category}>
        <Icon aria-hidden="true" size={21} />
        <span><strong>{title}</strong><small>{detail}</small></span>
        <input type="checkbox" aria-label={title} checked={enabled}
          disabled={command.blocked || remote.loading || remote.revalidating}
          onChange={(event) => command.run(path, { category, enabled: event.target.checked }, remote.refresh)} />
      </label>;
    })}
    <CommandState command={{ ...command, success: command.success && Boolean(settings) }} />
    {settings?.SHIFTS && settings.REPORTS && <p className="ob-notices-note">О закрытии смены и готовности отчёта придёт одно сообщение.</p>}
    <p className="ob-notices-note">Показаны доступные вам категории. Тихие часы гостя здесь не действуют.</p>
  </section>;
}
