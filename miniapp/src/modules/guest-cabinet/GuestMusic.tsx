import { useEffect, useMemo, useState } from 'react';
import { Disc3, Play } from 'lucide-react';
import { guestApi, guestError } from './guest-api';
import { GuestMusicPlayer } from './GuestMusicPlayer';
import './GuestMusic.css';

export type MusicContext = { credential: string; clubId: string };
export interface Release {
  id: string; revision: string; title: string; artist: string; type: 'SET' | 'TRACK';
  nightDate: string | null; nightTitle: string | null; published: boolean;
  hasCover: boolean; hasAudio: boolean;
}
export interface ReleasePage { items: Release[]; next: string | null }
export interface MusicWorkspace {
  upload: boolean; publish: boolean; catalogue: ReleasePage;
  nights: { id: string; date: string; title?: string | null }[];
}
export const musicPath = (club: string) => '/api/guest-club-music/' + encodeURIComponent(club);
export const nightLabel = (date: string) => new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
}).format(new Date(date + 'T12:00:00Z'));

function useMusicBlob(url: string | undefined, credential: string) {
  const [state, set] = useState<{ key: string; credential: string; src?: string; error?: string }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    set({ key: url, credential });
    async function load(path: string) {
      const response = await fetch(path, { headers: { 'X-Telegram-Init-Data': credential }, signal: controller.signal });
      if (!response.ok) throw new Error(String(response.status));
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      set({ key: path, credential, src: objectUrl });
    }
    void load(url).catch(() => {
      if (!controller.signal.aborted) set({ key: url, credential, error: 'Файл сейчас недоступен.' });
    });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [url, credential, attempt]);
  const active = state?.key === url && state?.credential === credential ? state : undefined;
  return { ...active, retry: () => retry((value) => value + 1) };
}

export function ReleaseCard({ item, base, credential, selected, listen, children }: {
  item: Release; base: string; credential: string; selected: boolean; listen: () => void;
  children?: React.ReactNode;
}) {
  const cover = useMusicBlob(item.hasCover ? base + '/' + item.id + '/cover?v=' + item.revision : undefined, credential);
  const audio = useMusicBlob(selected && item.hasAudio ? base + '/' + item.id + '/audio?v=' + item.revision : undefined, credential);
  const [failedSrc, setFailedSrc] = useState('');
  return <article className="gc-card gc-music-release">
    <div className="gc-music-head">
      {cover.src ? <img alt="" src={cover.src} className="gc-music-cover" /> :
        <span className="gc-music-cover" aria-hidden="true"><Disc3 /></span>}
      <div>
        <span className="gc-muted">{item.type === 'SET' ? 'DJ-сет' : 'Трек'}</span>
        <h3>{item.title}</h3><p>{item.artist}</p>
      </div>
    </div>
    {cover.error && <button className="gc-link" onClick={cover.retry}>Загрузить обложку ещё раз</button>}
    {item.nightDate && <p className="gc-muted">{[nightLabel(item.nightDate), item.nightTitle].filter(Boolean).join(' · ')}</p>}
    {item.hasAudio && (!selected ? <button className="gc-secondary" onClick={listen}><Play aria-hidden="true" />Слушать</button> :
      audio.error || (audio.src && failedSrc === audio.src) ?
        <div role="alert">Не удалось воспроизвести запись. <button className="gc-link" onClick={audio.retry}>Повторить</button></div> :
        audio.src ? <GuestMusicPlayer src={audio.src} title={item.title} start onError={() => setFailedSrc(audio.src!)} /> :
          <p role="status">Загружаем аудио…</p>)}
    {children}
  </article>;
}

type MusicCatalogueContext = MusicContext & { itemId?: string; request?: ReturnType<typeof guestApi>; enabled?: boolean };

export function GuestMusic(props: MusicCatalogueContext) {
  return <GuestMusicCatalogue key={props.clubId + '/' + props.credential + '/' + props.itemId} {...props} />;
}

function GuestMusicCatalogue({ clubId, itemId, credential, request, enabled = true }: MusicCatalogueContext) {
  const load = useMemo(() => request ?? guestApi(credential), [request, credential]);
  const [items, setItems] = useState<Release[]>([]);
  const [before, setBefore] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [selected, select] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [attempt, retry] = useState(0);
  const base = musicPath(clubId);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setError(''); setBusy(true);
    const read = itemId
      ? load<Release>(base + '/' + itemId, { signal: controller.signal }).then(item => ({ items: [item], next: null }))
      : load<ReleasePage>(base + (before ? '?before=' + before : ''), { signal: controller.signal });
    void read.then(page => {
      if (controller.signal.aborted) return;
      setItems(old => before ? [...old, ...page.items.filter(item => !old.some(it => it.id === item.id))] : page.items);
      setNext(page.next);
    }).catch(reason => { if (!controller.signal.aborted) setError(guestError(reason)); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [base, before, enabled, itemId, load, attempt]);
  return <section className="gc-music" aria-label="Музыка клуба">
    {enabled && items.map(item => <ReleaseCard key={item.id} item={item} base={base} credential={credential}
      selected={selected === item.id} listen={() => select(item.id)} />)}
    {busy && <p role="status">Загружаем музыку…</p>}
    {!busy && !error && !items.length && <p className="gc-card">У клуба пока нет опубликованных треков и DJ-сетов.</p>}
    {error && <div className="gc-card" role="alert">{error} <button className="gc-link" onClick={() => retry(n => n + 1)}>Повторить</button></div>}
    {!busy && !error && next && <button className="gc-secondary" onClick={() => setBefore(next)}>Показать ещё</button>}
  </section>;
}
