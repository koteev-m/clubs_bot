import { Images } from 'lucide-react';
import type { ReactNode } from 'react';

export function photoReportDate(eventDate: string) {
  if (!eventDate) return 'Дата не указана';
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(eventDate + 'T00:00:00Z'));
}

export default function GuestPhotoReportCard({ title, eventDate, photoCount, cover, open }: {
  title: string;
  eventDate: string;
  photoCount: number;
  cover: ReactNode;
  open: () => void;
}) {
  return <button type="button" className="gc-row gs-report-row" onClick={open}>
    {cover || <span className="gs-report-cover gs-report-fallback" aria-hidden="true"><Images /></span>}
    <span>
      <strong>{title}</strong>
      <time dateTime={eventDate}>{photoReportDate(eventDate)}</time>
      <small><Images aria-hidden="true" />{photoCount} фото</small>
    </span>
  </button>;
}
