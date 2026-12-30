import { SeasonEditor } from '../season/SeasonEditor';
import type { Tracking } from '../season/rewards/model';
import { useState } from 'react';
import { GuestMusicStaff } from '../guest-cabinet/GuestMusicStaff';
import { GuestInvitationStaff } from '../guest-cabinet/GuestInvitationStaff';
import { GuestLoyaltyStaff, GuestVisitStaff } from './GuestVisitStaff';
import '../guest-cabinet/guest-cabinet.css';

export function ClubGuestProgramStaff({ clubId, credential, permissions, only, music, season, club }: {
  club?: string;
  season?: boolean;
  music?: Tracking & { pending: boolean };
  only?: 'invitations' | 'visits' | 'loyalty';
  clubId: string;
  credential: string;
  permissions: string[];
}) {
  const props = { clubId, credential };
  const sections = [
    { id: 'music', label: 'Музыка', visible: permissions.some((code) => code === 'music.upload' || code === 'music.publish'), content: <GuestMusicStaff {...props}
      reportDirty={music?.reportDirty} reportPending={music?.reportPending} /> },
    { id: 'invitations', label: 'Приглашения и вход', visible: permissions.some((code) => code.startsWith('invitations.')), content: <GuestInvitationStaff {...props} /> },
    { id: 'visits', label: 'История входа', visible: permissions.includes('visits.correct'), content: <GuestVisitStaff {...props} /> },
    { id: 'loyalty', label: 'Лояльность', visible: permissions.includes('loyalty.manage'), content: <GuestLoyaltyStaff {...props} /> },
    { id: 'season', label: 'Паспорт сезона', visible: season, content: <SeasonEditor club={club} key={clubId} {...props} tracking={music} /> },
  ].filter((section) => section.visible && (!only || section.id === only));
  const [selected, select] = useState(sections[0]?.id);
  const active = sections.find((section) => section.id === selected) ?? sections[0];
  if (!active) return <p>Разделы гостевой программы недоступны.</p>;
  return <div className="gc-shell gc-staff-program">
    {sections.length > 1 && <nav className="ob-actions" aria-label="Настройки гостевой программы">
      {sections.map((section) => <button key={section.id} className="ob-button" aria-pressed={active.id === section.id}
        disabled={music?.pending}
        onClick={() => {
          if (active.id !== section.id && (!['music', 'season'].includes(active.id) || !music || music.canLeave())) select(section.id);
        }}>{section.label}</button>)}
    </nav>}
    {active.content}
  </div>;
}
