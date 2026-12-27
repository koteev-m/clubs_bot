import { useEffect, useRef, useState } from 'react';
import { ListMusic } from 'lucide-react';
import { GuestMusicStaff } from '../guest-cabinet/GuestMusicStaff';
import { ClubNewsComposer, type MusicNewsTarget } from './ClubNewsComposer';
import { ClubPlaylistEditor, ClubPlaylists } from './ClubPlaylists';
import { WorkPage } from './WorkPage';
import '../guest-cabinet/guest-cabinet.css';

export function ClubMusicWorkspace({
  direct, credential, clubId, name, back, backDisabled, canAnnounce, canManageReleases, canPreparePlaylists, canPublishPlaylists, canLeave, reportPending, reportDirty,
}: {
  direct?: 'music' | 'playlists';
  credential: string; clubId: string; name: string; back: () => void; backDisabled: boolean;
  canAnnounce: boolean; canManageReleases: boolean; canPreparePlaylists: boolean; canPublishPlaylists: boolean; canLeave: () => boolean;
  reportPending: (pending: boolean) => void; reportDirty: (dirty: boolean) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [target, setTarget] = useState<MusicNewsTarget>();
  const [showPlaylists, setShowPlaylists] = useState(direct === 'playlists');
  const [playlist, setPlaylist] = useState<string>();
  const trigger = useRef<HTMLButtonElement>();
  const announcing = Boolean(target && canAnnounce);
  const canManagePlaylists = canPreparePlaylists || canPublishPlaylists;
  const managingPlaylists = showPlaylists && canManagePlaylists;

  useEffect(() => {
    if (announcing || !trigger.current) return;
    trigger.current.focus();
    trigger.current = undefined;
  }, [announcing]);

  function goBack() {
    if (announcing) setTarget(undefined);
    else if (managingPlaylists) {
      if (!canLeave()) return;
      if (playlist) setPlaylist(undefined);
      else if (direct) back();
      else setShowPlaylists(false);
    } else back();
  }

  const title = announcing ? 'Новости клуба' : managingPlaylists ? 'Подборки клуба' : 'Музыка';
  return <WorkPage title={title} subtitle={name} back={goBack} backDisabled={backDisabled}>
    <div hidden={announcing || managingPlaylists}>
      {!direct && !editing && canManagePlaylists && <button type="button" className="ob-button" disabled={backDisabled}
        onClick={() => { if (canLeave()) setShowPlaylists(true); }}><ListMusic size={18} />Подборки клуба</button>}
      {direct !== 'playlists' && canManageReleases && <div className="gc-shell gc-staff-program">
        <GuestMusicStaff credential={credential} clubId={clubId} reportPending={reportPending} reportDirty={reportDirty} reportEditing={setEditing}
          openNews={canAnnounce ? (release, button) => {
            trigger.current = button;
            setTarget({ id: release.id, title: release.title, revision: release.revision });
          } : undefined} />
      </div>}
    </div>
    {target && canAnnounce && <ClubNewsComposer credential={credential} club={clubId} embedded
      music={target} topics={['MUSIC']} reportPending={reportPending} back={() => setTarget(undefined)} />}
    {managingPlaylists && (playlist
      ? <ClubPlaylistEditor key={playlist} credential={credential} clubId={clubId} id={playlist}
          canPrepare={canPreparePlaylists} canPublish={canPublishPlaylists} opened={setPlaylist} reportDirty={reportDirty} reportPending={reportPending} />
      : <ClubPlaylists credential={credential} clubId={clubId} canPrepare={canPreparePlaylists} select={setPlaylist} />)}
  </WorkPage>;
}
