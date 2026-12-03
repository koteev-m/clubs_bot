import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { ShowcaseClubDescription, ShowcaseClubHeading, ShowcaseNightCard, ShowcasePhotos, ShowcasePicture } from '../guest-cabinet/GuestShowcaseMedia';
import GuestPhotoReportCard from '../guest-cabinet/GuestPhotoReportCard';
import logo from '../../../prototypes/guest-showcase/media/logo.webp';
import cover from '../../../prototypes/guest-showcase/media/cover.webp';
import room from '../../../prototypes/guest-showcase/media/room.webp';
import booth from '../../../prototypes/guest-showcase/media/booth.webp';
import poster from '../../../prototypes/guest-showcase/media/frequency-preview.webp';

const demoNight = { startsAt: '2026-12-04T20:00:00Z', endsAt: '2026-12-05T04:00:00Z', timezone: 'Europe/Moscow' };
const demoPhotos = [{ src: room, alt: 'Танцпол демонстрационного клуба' }, { src: booth, alt: 'Бар демонстрационного клуба' }];

export default function ClubShowcaseExample({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [album, setAlbum] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="cse-dialog" aria-label="Пример оформления клуба" onClose={close}>
    <div className="cse-dialog-bar">
      <strong>Пример оформления клуба</strong>
      <button type="button" className="cse-icon" onClick={() => dialog.current?.close()} aria-label="Закрыть пример"><X /></button>
    </div>
    <div className="cse-dialog-tools">
      <div role="group" aria-label="Тема примера">
        <button type="button" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>Светлая</button>
        <button type="button" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>Тёмная</button>
      </div>
    </div>
    <p className="cse-preview-scope">Демонстрация · вымышленные данные и фотографии клуба «Контур»</p>
    <div className="cse-preview cse-example gc-shell gs-home gs-live-home" data-theme={theme}>
      <header className="gc-header">
        <ShowcaseClubHeading title="Контур" logo={<ShowcasePicture image={{ src: logo, alt: '' }} className="gs-logo" />} />
        <p className="gc-muted">Логотип рядом с названием клуба</p>
        <div className="gc-club-info"><ShowcaseClubDescription text="Камерный танцпол и вечерние сеты резидентов." /></div>
      </header>
      <figure>
        <ShowcasePicture image={{ src: cover, alt: 'Интерьер демонстрационного клуба' }} className="gs-cover" />
        <figcaption className="gc-muted">Обложка на главной клуба</figcaption>
      </figure>
      <ShowcaseNightCard night={demoNight} title="Частота" enhanced
        picture={<ShowcasePicture image={{ src: poster, alt: 'Демонстрационная афиша' }} className="gs-preview" />} />
      <p className="gc-muted">Афиша в карточке ближайшей ночи</p>
      <ShowcasePhotos photos={demoPhotos} />
      <p className="gc-muted">Постоянная подборка фотографий клуба</p>
      <section aria-label="Пример фотоотчёта">
        <h2>Фотоотчёты</h2>
        <GuestPhotoReportCard title="Ночной ритм" eventDate="2026-11-28" photoCount={demoPhotos.length}
          cover={<ShowcasePicture image={demoPhotos[1]} className="gs-report-cover" />} open={() => setAlbum(!album)} />
        <p className="gc-muted">Альбом конкретной вечеринки с датой и обложкой из снимков</p>
        {album && <ShowcasePhotos photos={demoPhotos} title="Ночной ритм" />}
      </section>
    </div>
  </dialog>;
}
