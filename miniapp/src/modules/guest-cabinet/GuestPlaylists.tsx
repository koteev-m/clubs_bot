import { useEffect, useState } from 'react';
import { ChevronLeft, ListMusic } from 'lucide-react';
import { musicPath, ReleaseCard, type Release } from './GuestMusic';
import { guestApi, guestError } from './guest-api';

export type PlaylistSummary = { id: string; title: string; description: string };
type PlaylistPage = { items: PlaylistSummary[]; next: string | null };
type OpenPlaylist = PlaylistSummary & { items: Release[] };

export function GuestPlaylists({ clubId, credential, request, playlistId, open, back, enabled }: {
  clubId: string; credential: string; request: ReturnType<typeof guestApi>; playlistId?: string;
  open: (id: string) => void; back: () => void; enabled: boolean;
}) {
  const [list, setList] = useState<PlaylistPage>();
  const [detail, setDetail] = useState<OpenPlaylist>();
  const [before, setBefore] = useState<string>();
  const [attempt, retry] = useState(0);
  const [playing, play] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const base = musicPath(clubId);
  const path = base + '/playlists';
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setError(''); setBusy(true);
    const options = { signal: controller.signal };
    const read = playlistId
      ? request<OpenPlaylist>(path + '/' + playlistId, options).then(data => {
          if (!controller.signal.aborted) setDetail(data);
        })
      : request<PlaylistPage>(path + (before ? '?before=' + before : ''), options).then(data => {
          if (!controller.signal.aborted) {
            setList(old => before && old ? { ...data, items: [...old.items, ...data.items] } : data);
          }
        });
    void read.catch(failure => {
      if (!controller.signal.aborted) { setDetail(undefined); play(''); setError(guestError(failure)); }
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [request, path, playlistId, before, attempt, enabled]);

  return <section className="gc-music" aria-label="Подборки клуба">
    <button type="button" className="gc-back" onClick={back}>
      <ChevronLeft aria-hidden="true" />{playlistId ? 'К подборкам' : 'К музыке'}
    </button>
    {enabled && !playlistId && <h2>Подборки клуба</h2>}
    {enabled && !playlistId && list?.items.map(item => <article className="gc-card" key={item.id}>
      <h3>{item.title}</h3>
      {item.description && <p>{item.description}</p>}
      <button className="gc-secondary" type="button" onClick={() => open(item.id)}>
        <ListMusic size={18} aria-hidden="true" />Открыть подборку «{item.title}»
      </button>
    </article>)}
    {enabled && detail && <>
      <section className="gc-card">
        <h2>{detail.title}</h2>{detail.description && <p>{detail.description}</p>}
        {!detail.items.length && <p>В подборке больше нет доступных записей.</p>}
      </section>
      {detail.items.map(item => <ReleaseCard key={item.id} item={item} base={base} credential={credential}
        selected={playing === item.id} listen={() => play(item.id)} />)}
    </>}
    {busy && <p role="status">Загружаем подборки…</p>}
    {error && <p role="alert">{error} <button type="button" className="gc-link" onClick={() => retry(n => n + 1)}>Повторить</button></p>}
    {!busy && !error && !playlistId && list?.items.length === 0 && <p className="gc-card">У клуба пока нет опубликованных подборок.</p>}
    {!busy && !error && !playlistId && list?.next && <button type="button" className="gc-secondary"
      onClick={() => setBefore(list.next!)}>Показать ещё</button>}
  </section>;
}
