import { useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { TelegramProvider } from '../../src/app/providers/TelegramProvider';
import { ThemeProvider } from '../../src/app/providers/ThemeProvider';
import { GuestSession } from '../../src/modules/guest-cabinet/GuestCabinet';
import type { ShowcaseMedia } from '../../src/modules/guest-cabinet/GuestShowcaseMedia';
import { saveDraft } from '../../src/modules/guest-cabinet/GuestCheckout';
import { createFixture, storageKey } from './fixture';
import logo from './media/logo.webp';
import cover from './media/cover.webp';
import room from './media/room.webp';
import booth from './media/booth.webp';
import frequency from './media/frequency-preview.webp';
import frequencyPoster from './media/frequency-poster.webp';
import afterHours from './media/after-hours-preview.webp';
import afterHoursPoster from './media/after-hours-poster.webp';
import '../../src/index.css';

const nightSummaries = {
  '15': 'Хаус и UK garage в основном зале.',
  '16': 'Дип-хаус и даб в основном зале.',
};
const demoMedia: ShowcaseMedia = {
  logo: { src: logo, alt: '' },
  cover: { src: cover, alt: '' },
  photos: [
    { src: room, alt: 'Вымышленный зал клуба с мягким светом и металлическим декором' },
    { src: booth, alt: 'Демонстрационный снимок диджейского пульта' },
  ],
  nights: {
    '15': {
      summary: nightSummaries['15'],
      preview: { src: frequency, alt: '' },
      poster: { src: frequencyPoster, alt: 'Афиша «Частота». Контур, ночной клуб. House и UK garage.' },
    },
    '16': {
      summary: nightSummaries['16'],
      preview: { src: afterHours, alt: '' },
      poster: { src: afterHoursPoster, alt: 'Афиша «После полуночи». Контур, ночной клуб. Deep house и dub.' },
    },
  },
};

const params = new URLSearchParams(location.search);
const showcase: ShowcaseMedia = params.get('media') === 'none'
  ? { nights: Object.fromEntries(Object.entries(nightSummaries).map(([id, summary]) => [id, { summary }])) }
  : demoMedia;
const fixture = createFixture(params.get('state'));
saveDraft(storageKey + '.checkout', fixture.draft);
const theme = params.get('theme') ?? localStorage.getItem(storageKey + '.theme') ?? 'dark';
if (theme === 'light' || theme === 'dark' || theme === 'auto') {
  localStorage.setItem(storageKey + '.theme', theme);
}

function Showcase() {
  const [home, setHome] = useState(fixture.home);
  const refresh = useCallback(async () => {
    const snapshot = fixture.home();
    setHome(snapshot);
    return snapshot;
  }, []);
  return <GuestSession home={home} refresh={refresh} credential="local-showcase"
    request={fixture.request} showcase={showcase} />;
}

createRoot(document.getElementById('root')!).render(
  <TelegramProvider><ThemeProvider><Showcase /></ThemeProvider></TelegramProvider>,
);
