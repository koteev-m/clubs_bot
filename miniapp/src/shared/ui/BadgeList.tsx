import { format } from 'date-fns';
import { ru } from 'date-fns/locale';
import { GuestGamificationBadge } from '../../modules/guest/api/gamification.api';

const formatEarnedAt = (value?: string | null) => {
  if (!value) return '';
  try {
    return format(new Date(value), 'dd MMM yyyy', { locale: ru });
  } catch {
    return '';
  }
};

export default function BadgeList({ badges }: { badges: GuestGamificationBadge[] }) {
  if (badges.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-divider bg-surface p-4 text-sm text-muted">
        Бейджей пока нет.
      </div>
    );
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {badges.map((badge) => {
        const earned = Boolean(badge.earnedAt);
        const earnedText = formatEarnedAt(badge.earnedAt) || '—';
        return (
          <div
            key={badge.code}
            className={`rounded-lg border p-3 space-y-1 ${
              earned ? 'border-success bg-success-soft' : 'border-divider bg-surface'
            }`}
          >
            <div className="flex items-center gap-2">
              <div
                className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold ${
                  earned ? 'bg-success-soft text-success' : 'bg-tint text-muted'
                }`}
              >
                {badge.icon ?? '★'}
              </div>
              <div className="text-sm font-medium text-ink">{badge.nameRu}</div>
            </div>
            <div className="text-xs text-muted">
              {earned ? `Получен ${earnedText}` : 'Ещё не получен'}
            </div>
          </div>
        );
      })}
    </div>
  );
}
