import { useEffect, useRef, useState } from 'react';
import { GuestMusicStaff } from '../guest-cabinet/GuestMusicStaff';
import { ClubNewsComposer, type MusicNewsTarget } from './ClubNewsComposer';
import { Shell } from './OnboardingShared';
import '../guest-cabinet/guest-cabinet.css';

export function ClubMusicWorkspace({ credential, clubId, name, back, backDisabled, canAnnounce, reportPending }: {
  credential: string; clubId: string; name: string; back: () => void; backDisabled: boolean;
  canAnnounce: boolean; reportPending: (pending: boolean) => void;
}) {
  const [target, setTarget] = useState<MusicNewsTarget>();
  const trigger = useRef<HTMLButtonElement>();
  const announcing = Boolean(target && canAnnounce);

  useEffect(() => {
    if (announcing || !trigger.current) return;
    trigger.current.focus();
    trigger.current = undefined;
  }, [announcing]);

  return <Shell title={announcing ? 'Новости клуба' : 'Музыка'} subtitle={name}
    back={announcing ? () => setTarget(undefined) : back} backDisabled={backDisabled}>
    <div hidden={announcing}>
      <div className="gc-shell gc-staff-program">
      <GuestMusicStaff credential={credential} clubId={clubId} reportPending={reportPending}
        openNews={canAnnounce ? (release, button) => {
          trigger.current = button;
          setTarget({ id: release.id, title: release.title, revision: release.revision });
        } : undefined} />
      </div>
    </div>
    {target && canAnnounce && <ClubNewsComposer credential={credential} club={clubId} embedded
      music={target} reportPending={reportPending} back={() => setTarget(undefined)} />}
  </Shell>;
}
