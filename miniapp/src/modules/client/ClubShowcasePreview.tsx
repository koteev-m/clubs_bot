import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import ClubShowcaseImage, { type ShowcaseImageAccess } from './ClubShowcaseImage';
import type { ShowcaseAsset, ShowcaseDraft, ShowcaseRef, ShowcaseSnapshot } from './clubShowcase.types';
import '../guest-cabinet/guest-cabinet.css';
import { localDay } from '../guest-cabinet/guest-format';
import { ShowcaseClubDescription, ShowcaseClubHeading, ShowcaseGallery, ShowcaseNightCard, ShowcaseNightDetails } from '../guest-cabinet/GuestShowcaseMedia';

export default function ClubShowcasePreview({ access, snapshot, draft, assets, businessDate, close }: {
  access: ShowcaseImageAccess;
  snapshot: ShowcaseSnapshot;
  draft: ShowcaseDraft;
  assets: Record<string, ShowcaseAsset>;
  businessDate?: string;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [width, setWidth] = useState<320 | 390 | 430>(320);
  const [full, setFull] = useState(false);
  const night = snapshot.night;
  const nightTitle = draft.title?.trim() || night?.title || '';
  const summary = draft.description?.trim();
  const poster = draft.poster && assets[draft.poster.assetId]?.full;
  const date = businessDate ?? (night && localDay(night.startsAt, night.timezone));
  const weekday = date ? new Intl.DateTimeFormat('ru-RU', { weekday: 'long', timeZone: 'UTC' })
    .format(new Date(date + 'T00:00:00Z')) : undefined;
  const render = (reference: ShowcaseRef | null | undefined, className: string, mode: 'crop' | 'full' | 'logo' = 'crop') => {
    if (!reference) return null;
    const variant = mode === 'full' ? 'full' : 'preview';
    return <ClubShowcaseImage key={reference.assetId} access={access} reference={reference} variant={variant}
      image={assets[reference.assetId]?.[variant]} className={className}
      crop={mode === 'crop'} decorative={mode === 'logo'} />;
  };
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="cse-dialog" aria-label="Предпросмотр гостевой витрины" onClose={close}>
    <div className="cse-dialog-bar">
      <strong>Предпросмотр черновика</strong>
      <button type="button" className="cse-icon" onClick={() => dialog.current?.close()} aria-label="Закрыть предпросмотр"><X /></button>
    </div>
    <div className="cse-dialog-tools">
      <div role="group" aria-label="Ширина предпросмотра">
        <button type="button" aria-pressed={width === 320} onClick={() => setWidth(320)}>320 px</button>
        <button type="button" aria-pressed={width === 390} onClick={() => setWidth(390)}>390 px</button>
        <button type="button" aria-pressed={width === 430} onClick={() => setWidth(430)}>430 px</button>
      </div>
      <div role="group" aria-label="Тема предпросмотра">
        <button type="button" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>Светлая</button>
        <button type="button" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>Тёмная</button>
      </div>
      {night && <div role="group" aria-label="Отображение афиши">
        <button type="button" aria-pressed={!full} onClick={() => setFull(false)}>Карточка ночи</button>
        <button type="button" aria-pressed={full} onClick={() => setFull(true)}>Полная афиша</button>
      </div>}
    </div>
    <p className="cse-preview-scope">{night
      ? 'Фрагмент витрины · выбранная ночь. Бронирование в предпросмотре недоступно.'
      : 'Фрагмент главной · название, описание, обложка и фотографии клуба.'}</p>
    <div className="cse-dialog-scroller">
      <div className="cse-preview gc-shell gs-home gs-live-home" data-theme={theme} style={{ width }}>
        {night ? full
          ? <ShowcaseNightDetails night={night} title={nightTitle} summary={summary}
              poster={render(draft.poster, 'gs-poster', 'full')} />
          : <ShowcaseNightCard night={night} title={nightTitle || weekday || 'Клубная ночь'} weekday={weekday}
              wide={Boolean(poster && poster.width > poster.height)} summary={summary}
              picture={render(draft.poster, 'gs-preview', 'full')} />
        : <>
          <header className="gc-header">
            <ShowcaseClubHeading title={snapshot.club.name} cover={render(draft.cover, 'gs-cover')}
              logo={render(draft.logo, draft.logoPresentation === 'WORDMARK' ? 'gs-wordmark' : 'gs-logo', 'logo')} />
            {snapshot.club.description?.trim() && <div className="gc-club-info">
              <ShowcaseClubDescription text={snapshot.club.description.trim()} />
            </div>}
          </header>
          {draft.photos.length > 0 && <ShowcaseGallery>
            {draft.photos.map((photo) => render(photo, 'gs-photo'))}
          </ShowcaseGallery>}
        </>}
      </div>
    </div>
  </dialog>;
}

export function showcaseNightInterval(night: NonNullable<ShowcaseSnapshot['night']>) {
  const start = new Date(night.startsAt);
  const end = new Date(night.endsAt);
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      timeZone: night.timezone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    }).formatRange(start, end);
  } catch (error) {
    if (error instanceof RangeError) return '';
    throw error;
  }
}
