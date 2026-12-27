import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, X } from 'lucide-react';
import { distinctDate, nightHours, shortDate, time } from './guest-format';
import { loadShowcaseImage, type GuestImageAccess, type GuestImageRef, type Home, type Night } from './guest-api';
import './guest-showcase.css';

export interface ShowcaseImage {
  src: string;
  alt: string;
  position?: string;
  width?: number;
  height?: number;
  access?: GuestImageAccess;
}

type ShowcasePhoto = ShowcaseImage | { preview: ShowcaseImage; full: ShowcaseImage };

export interface NightShowcase {
  summary?: string;
  preview?: ShowcaseImage;
  poster?: ShowcaseImage;
}

export interface ShowcaseMedia {
  logo?: ShowcaseImage;
  logoPresentation?: NonNullable<Home['media']>['logoPresentation'];
  cover?: ShowcaseImage;
  photos?: ShowcasePhoto[];
  nights: Readonly<Record<string, NightShowcase>>;
}

function focusPercent(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? 100 * Math.min(1, Math.max(0, value)) : 50;
}

function publishedImage(image: GuestImageRef, access: GuestImageAccess): ShowcaseImage {
  return {
    src: image.url, alt: image.alt, width: image.width, height: image.height, access,
    position: `${focusPercent(image.focusX)}% ${focusPercent(image.focusY)}%`,
  };
}

export function publishedNight(night: Night, club: Omit<GuestImageAccess, 'scopeId'>): NightShowcase | undefined {
  const summary = night.description?.trim() || undefined;
  const poster = night.poster;
  if (!summary && !poster) return undefined;
  const access = { ...club, scopeId: night.id };
  return {
    summary,
    preview: poster ? publishedImage(poster.preview, access) : undefined,
    poster: poster ? publishedImage(poster.full, access) : undefined,
  };
}

export function publishedShowcase(home: Home, credential: string): ShowcaseMedia | undefined {
  const { media, clubId } = home;
  const nights: Record<string, NightShowcase> = {};
  for (const night of home.nights) {
    const content = publishedNight(night, { clubId, credential });
    if (content) nights[night.id] = content;
  }
  if (!media?.logo && !media?.cover && !media?.photos?.length && !Object.keys(nights).length) return undefined;
  const access = { clubId, scopeId: '0', credential };
  return {
    logo: media?.logo ? publishedImage(media.logo, access) : undefined,
    logoPresentation: media?.logoPresentation,
    cover: media?.cover ? publishedImage(media.cover, access) : undefined,
    photos: media?.photos?.map(({ preview, full }) => ({
      preview: publishedImage(preview, access),
      full: publishedImage(full, access),
    })),
    nights,
  };
}

function useShowcaseSource({ src, access }: ShowcaseImage, enabled: boolean) {
  const clubId = access?.clubId;
  const scopeId = access?.scopeId;
  const credential = access?.credential;
  const photoReport = access?.photoReport;
  const [loaded, setLoaded] = useState<{ path: string; credential: string; url?: string }>();
  useEffect(() => {
    if (!clubId || !scopeId || !credential || !enabled) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    const deadline = window.setTimeout(() => {
      controller.abort();
      setLoaded({ path: src, credential });
    }, 15_000);
    void loadShowcaseImage({ clubId, scopeId, credential, photoReport }, src, controller.signal).then(
      (blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setLoaded({ path: src, credential, url: objectUrl });
      },
    ).catch(() => {
      if (!controller.signal.aborted) setLoaded({ path: src, credential });
    }).finally(() => window.clearTimeout(deadline));
    return () => {
      window.clearTimeout(deadline);
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [clubId, credential, enabled, photoReport, scopeId, src]);
  if (!access) return { url: src, pending: false };
  if (loaded?.path !== src || loaded?.credential !== credential) return { pending: true };
  return { url: loaded.url, pending: false };
}

export function ShowcasePicture({ image, className, lazy = false, fallback, action }: {
  image: ShowcaseImage;
  className: string;
  lazy?: boolean;
  fallback?: ReactNode;
  action?: { label: string; onClick: () => void };
}) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const [entered, setEntered] = useState(false);
  const placeholder = useRef<HTMLSpanElement>(null);
  const waitForView = Boolean(lazy && image.access && !entered);
  useEffect(() => {
    if (!waitForView || !placeholder.current) return;
    if (typeof IntersectionObserver === 'undefined') { setEntered(true); return; }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) setEntered(true);
    }, { rootMargin: '160px' });
    observer.observe(placeholder.current);
    return () => observer.disconnect();
  }, [waitForView]);
  const { url, pending } = useShowcaseSource(image, !waitForView);
  if (pending && className === 'gs-cover') return null;
  if (pending) return <span ref={placeholder} aria-hidden="true" className={`${className} gs-image-placeholder`}
    style={image.width && image.height && (className === 'gs-poster' || className === 'gs-preview') ? { aspectRatio: `${image.width} / ${image.height}` } : undefined} />;
  if (!url || failedUrl === url) return <>{fallback}</>;
  const picture = <img className={className} src={url} alt={action ? '' : image.alt}
    width={image.width} height={image.height} loading={lazy && !image.access ? 'lazy' : undefined} decoding={className === 'gs-cover' ? 'sync' : 'async'}
    style={{ objectPosition: image.position }} onError={() => setFailedUrl(url)} />;
  return action
    ? <button type="button" className="gs-photo-button" aria-label={action.label} onClick={action.onClick}>{picture}</button>
    : picture;
}

export function ShowcaseNightTime({ night }: { night: Pick<Night, 'startsAt' | 'endsAt' | 'timezone'> }) {
  const { startsAt, endsAt, timezone } = night;
  const end = distinctDate(endsAt, startsAt, timezone);
  return <span className="gs-night-time">
    <span><CalendarDays aria-hidden="true" />{shortDate(startsAt, timezone)}{end && ' → ' + end}</span>
    <span><Clock3 aria-hidden="true" />{time(startsAt, timezone)}–{time(endsAt, timezone)}</span>
  </span>;
}

export function ShowcaseClubDescription({ text }: { text: string }) {
  const descriptionId = useId();
  const description = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  useEffect(() => {
    const node = description.current;
    if (!node || expanded) return;
    const measure = () => setClipped(node.scrollHeight > node.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [expanded, text]);
  return <>
    <p className="gc-club-description" id={descriptionId} data-expanded={expanded} ref={description}>{text}</p>
    {(clipped || expanded) && <button className="gc-link gs-club-description-toggle" type="button"
      aria-expanded={expanded} aria-controls={descriptionId} onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Свернуть описание' : 'Читать описание'}
    </button>}
  </>;
}

function PhotoViewer({ image, selected, count, onChange, onClose }: {
  image: ShowcaseImage;
  selected: number;
  count: number;
  onChange: (index: number) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog className="gs-photo-dialog" ref={dialog} onClose={onClose} aria-label="Фотографии клуба">
    <header className="gs-photo-toolbar">
      <h2>Фото {selected + 1} из {count}</h2>
      <button type="button" aria-label="Закрыть фотографию" onClick={() => dialog.current?.close()}><X aria-hidden="true" /></button>
    </header>
    <ShowcasePicture key={image.src} image={image} className="gs-photo-full"
      fallback={<p>Фотография сейчас недоступна.</p>} />
    {count > 1 && <div className="gs-photo-toolbar" aria-label="Перелистывание фотографий">
      <button type="button" aria-label="Предыдущая фотография" disabled={selected === 0}
        onClick={() => onChange(selected - 1)}><ChevronLeft aria-hidden="true" /></button>
      <button type="button" aria-label="Следующая фотография" disabled={selected === count - 1}
        onClick={() => onChange(selected + 1)}><ChevronRight aria-hidden="true" /></button>
    </div>}
  </dialog>;
}

export function ShowcaseGallery({ children, viewer, title = 'Фотографии клуба' }: { children: ReactNode; viewer?: ReactNode; title?: string }) {
  return <section className="gs-gallery" aria-label={title}>
    <h2>{title}</h2>
    <div>{children}</div>
    {viewer}
  </section>;
}

export function ShowcasePhotos({ photos, title = 'Фотографии клуба', registerViewer }: {
  photos: ShowcasePhoto[]; title?: string; registerViewer?: (close?: () => void) => void;
}) {
  const [selected, setSelected] = useState<number>();
  const entries = photos.map((photo) => 'preview' in photo ? photo : { preview: photo, full: photo });
  const active = selected === undefined ? undefined : entries[selected];
  const showing = Boolean(active);
  useEffect(() => {
    if (!showing || !registerViewer) return;
    registerViewer(() => setSelected(undefined));
    return () => registerViewer(undefined);
  }, [showing, registerViewer]);
  return <ShowcaseGallery title={title} viewer={active && selected !== undefined && <PhotoViewer
    image={active.full} selected={selected} count={entries.length} onChange={setSelected}
    onClose={() => setSelected(undefined)} />}>
    {entries.map(({ preview }, index) => <ShowcasePicture key={preview.src} image={preview}
      className="gs-photo" lazy action={{
        label: `Открыть фотографию ${index + 1}${preview.alt ? ': ' + preview.alt : ''}`,
        onClick: () => setSelected(index),
      }} />)}
  </ShowcaseGallery>;
}

export function ShowcaseClubHeading({ title, cover, logo, caption }: {
  title: string; cover?: ReactNode; logo?: ReactNode; caption?: string;
}) {
  return <div className="gs-brand">
    {cover}
    <div className="gs-club-title">
      {logo}
      <div className="gs-club-label"><h1>{title}</h1>{caption && <small>{caption}</small>}</div>
    </div>
  </div>;
}

type NightTiming = Pick<Night, 'startsAt' | 'endsAt' | 'timezone'>;

function ShowcaseTableAction({ secondary, action, label = 'Выбрать стол' }: {
  secondary?: boolean; action?: () => void; label?: string;
}) {
  return <button type="button" className={secondary ? 'gc-secondary' : 'gc-primary'}
    aria-disabled={!action || undefined} onClick={action}>{label}</button>;
}

export function ShowcaseNightCard({ night, title, weekday, picture, wide, summary, secondary, open, reserve }: {
  night: NightTiming; title: string; weekday?: string; picture?: ReactNode; wide?: boolean; summary?: string;
  secondary?: boolean; open?: () => void; reserve?: () => void;
}) {
  return <section className="gc-card gc-night-hero gs-feature" aria-label={title}>
    <button type="button" className="gs-night-open" data-wide={wide || undefined} aria-disabled={!open || undefined} onClick={open}>
      {picture}
      <span className="gs-night-meta">
        {weekday && weekday !== title && <span className="gs-weekday">{weekday}</span>}
        <span className="gc-hero-title">{title}</span>
        <ShowcaseNightTime night={night} />
      </span>
    </button>
    {summary && <p className="gs-night-summary">{summary}</p>}
    <ShowcaseTableAction action={reserve} secondary={secondary} />
  </section>;
}

export function ShowcaseNightDetails({ night, title, summary, poster, checkout, secondary, reserve, label, showTableAction = true }: {
  night: NightTiming; title: string; summary?: string; poster?: ReactNode; checkout?: ReactNode;
  secondary?: boolean; reserve?: () => void; label?: string; showTableAction?: boolean;
}) {
  return <section className="gc-card gs-detail">
    <h1>{title || nightHours(night)}</h1>
    <ShowcaseNightTime night={night} />
    {summary && <p className="gs-night-summary">{summary}</p>}
    {checkout}
    {showTableAction && <ShowcaseTableAction action={reserve} secondary={secondary} label={label} />}
    {poster}
  </section>;
}
