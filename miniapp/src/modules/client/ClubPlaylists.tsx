import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { type Release, type ReleasePage } from '../guest-cabinet/GuestMusic';
import type { PlaylistSummary } from '../guest-cabinet/GuestPlaylists';
import { CommandState, RemoteState } from './OnboardingShared';
import { OnboardingError } from './onboarding.api';
import { useCommand, useRemote } from './onboarding.hooks';

type Summary = PlaylistSummary & { revision: string; publishedRevision: string | null };
type Draft = { title: string; description: string; releaseIds: string[] };
type Saved = Summary & Draft & { items: Release[] };

export function ClubPlaylists({ credential, clubId, select, canPrepare }: {
  credential: string; clubId: string; select: (id: string) => void; canPrepare: boolean;
}) {
  const [before, setBefore] = useState<string>();
  const base = '/api/client/clubs/' + clubId + '/music-playlists';
  const list = useRemote<{ items: Summary[]; next: string | null }>(credential, base + (before ? '/page/' + before : ''));
  return <section className="po-card ob-card">
    {canPrepare && <button type="button" className="ob-button ob-primary" onClick={() => select('new')}><Plus size={18} />Создать подборку</button>}
    <RemoteState {...list} />
    {!!list.data && !list.data.items.length && <p>У клуба пока нет подборок.</p>}
    {list.data?.items.map(item => <div className="gc-playlist-row" key={item.id}>
      <button type="button" className="ob-button" onClick={() => select(item.id)}>{item.title}</button>
      <span>{item.publishedRevision
        ? item.publishedRevision === item.revision ? 'Опубликована' : 'Опубликована предыдущая версия'
        : 'Черновик'}</span>
    </div>)}
    <div className="ob-actions">
      {before && <button type="button" className="ob-button" onClick={() => setBefore(undefined)}>К новым подборкам</button>}
      {list.data?.next && <button type="button" className="ob-button" onClick={() => setBefore(list.data!.next!)}>Следующие подборки</button>}
    </div>
  </section>;
}

const empty: Draft = { title: '', description: '', releaseIds: [] };
const draftOf = (value: Saved): Draft => ({ title: value.title, description: value.description, releaseIds: value.releaseIds });

export function ClubPlaylistEditor({ credential, clubId, id, opened, reportDirty, reportPending, canPrepare, canPublish }: {
  credential: string; clubId: string; id: string; opened: (id: string) => void;
  reportDirty: (dirty: boolean) => void; reportPending: (pending: boolean) => void; canPrepare: boolean; canPublish: boolean;
}) {
  const base = '/api/client/clubs/' + clubId + '/music-playlists';
  const path = base + '/' + id;
  const fresh = id === 'new';
  const [saved, setSaved] = useState<Saved>();
  const [draft, setDraft] = useState<Draft>(empty);
  const [names, setNames] = useState<Record<string, string>>({});
  const [before, setBefore] = useState<string>();
  const [chosen, choose] = useState('');
  const dirty = JSON.stringify(saved ? draftOf(saved) : empty) !== JSON.stringify(draft);
  const command = useCommand<Saved>(credential);
  const conflict = command.error instanceof OnboardingError && command.error.code === 'version_conflict';

  function install(value: Saved) {
    setSaved(value);
    setDraft(draftOf(value));
    setNames(Object.fromEntries(value.items.map(item => [item.id, item.title])));
  }
  const remote = useRemote<Saved>(credential, fresh ? null : path, undefined, {
    onSuccess: data => { if (!saved) install(data); },
  });
  const options = useRemote<ReleasePage>(credential, canPrepare ? base + '/releases' + (before ? '/page/' + before : '') : null);
  const denied = [remote.error, options.error, command.error].some(error =>
    error instanceof OnboardingError && [401, 403, 404].includes(error.status));
  const available = options.data?.items.filter(item => !draft.releaseIds.includes(item.id)) ?? [];
  useEffect(() => {
    reportDirty(dirty);
    return () => reportDirty(false);
  }, [dirty, reportDirty]);
  useEffect(() => {
    reportPending(command.blocked);
    return () => reportPending(false);
  }, [command.blocked, reportPending]);

  function reorder(index: number, step: number) {
    const releaseIds = [...draft.releaseIds];
    const neighbour = index + step;
    [releaseIds[index], releaseIds[neighbour]] = [releaseIds[neighbour], releaseIds[index]];
    setDraft({ ...draft, releaseIds });
  }
  function add() {
    const item = available.find(item => item.id === chosen);
    if (!item || draft.releaseIds.length >= 50) return;
    setNames(old => ({ ...old, [item.id]: item.title }));
    setDraft({ ...draft, releaseIds: [...draft.releaseIds, item.id] });
    choose('');
  }
  function publication(publish: boolean) {
    if (!saved || (publish && dirty)) return;
    command.run(path + '/publication', { revision: saved.revision, publish }, value => {
      if (publish || !dirty) install(value);
      else setSaved(value);
    });
  }
  function reload() {
    setSaved(undefined);
    setDraft(empty);
    setNames({});
    command.reset();
    remote.refresh();
  }

  return <section className="po-card ob-card gc-playlist-editor">
    {!fresh && <RemoteState {...remote} />}
    {(fresh || saved) && !denied && <>
      {dirty && <p className="po-muted">Изменения ещё не сохранены. Они не видны гостям.</p>}
      {saved && <p role="status">{saved.publishedRevision
        ? saved.publishedRevision === saved.revision ? 'Опубликована' : 'Опубликована предыдущая версия'
        : 'Черновик'}</p>}
      {canPrepare && <form onSubmit={event => {
        event.preventDefault();
        if (conflict || command.blocked) return;
        command.run(fresh ? base : path, { ...draft, ...(!fresh && saved ? { revision: saved.revision } : {}) },
          value => { if (fresh) opened(value.id); else install(value); }, fresh ? 'POST' : 'PUT');
      }}>
        <fieldset disabled={command.blocked || conflict}>
          <legend>Состав подборки</legend>
          <label className="ob-field">Название<input required maxLength={120} value={draft.title}
            onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
          <label className="ob-field">Описание<textarea maxLength={800} value={draft.description}
            onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
          <ol className="gc-playlist-order">
            {draft.releaseIds.map((release, index) => {
              const label = names[release] ?? 'Недоступный релиз';
              return <li key={release}>
                <span>{label}</span>
                <div className="ob-actions">
                  <button type="button" className="ob-button" disabled={index === 0} aria-label={label + ' выше'}
                    onClick={() => reorder(index, -1)}><ArrowUp size={17} /></button>
                  <button type="button" className="ob-button" disabled={index === draft.releaseIds.length - 1}
                    aria-label={label + ' ниже'} onClick={() => reorder(index, 1)}><ArrowDown size={17} /></button>
                  <button type="button" className="ob-button" aria-label={'Убрать ' + label}
                    onClick={() => setDraft({ ...draft, releaseIds: draft.releaseIds.filter(item => item !== release) })}><X size={17} /></button>
                </div>
              </li>;
            })}
          </ol>
          <RemoteState {...options} />
          <label className="ob-field">Опубликованный релиз
            <select value={chosen} onChange={event => choose(event.target.value)}>
              <option value="">Выбрать релиз</option>
              {available.map(item => <option key={item.id} value={item.id}>{item.title} · {item.artist}</option>)}
            </select>
          </label>
          <div className="ob-actions">
            <button type="button" className="ob-button" disabled={!chosen || draft.releaseIds.length >= 50} onClick={add}>Добавить в подборку</button>
            {before && <button type="button" className="ob-button" onClick={() => { choose(''); setBefore(undefined); }}>К новым релизам</button>}
            {options.data?.next && <button type="button" className="ob-button" onClick={() => { choose(''); setBefore(options.data!.next!); }}>Следующие релизы</button>}
          </div>
          {draft.releaseIds.length === 50 && <p>Достигнут лимит в 50 релизов.</p>}
          <button type="submit" className="ob-button ob-primary" disabled={!draft.title.trim() || (!fresh && !dirty)}>
            Сохранить черновик
          </button>
        </fieldset>
      </form>}
      {!canPrepare && saved && <>
        <h2>{saved.title}</h2>{saved.description && <p>{saved.description}</p>}
        <ol>{saved.releaseIds.map(id => <li key={id}>{names[id] ?? 'Недоступный релиз'}</li>)}</ol>
      </>}
      {saved && canPublish && <div className="ob-actions gc-playlist-publication">
        <button type="button" className="ob-button" disabled={command.blocked || conflict || dirty ||
          !saved.releaseIds.length || saved.publishedRevision === saved.revision}
          onClick={() => publication(true)}>Опубликовать сохранённую версию</button>
        {saved.publishedRevision && <button type="button" className="ob-button" disabled={command.blocked || conflict}
          onClick={() => publication(false)}>Снять с публикации</button>}
      </div>}
    </>}
    {denied && <p role="alert">Управление подборками недоступно.</p>}
    <CommandState command={command} refresh={conflict && !fresh ? reload : undefined} />
  </section>;
}
