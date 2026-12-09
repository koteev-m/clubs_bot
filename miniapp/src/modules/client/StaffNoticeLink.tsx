import SupportShell from '../support/pages/SupportShell';
import ClubCabinet from './ClubCabinet';
import { RemoteState, Shell } from './OnboardingShared';
import { useRemote } from './onboarding.hooks';

type Target = {
  clubId: string;
  subjectId: string;
  category: 'BOOKINGS' | 'SUPPORT';
  nightId?: string;
};

export default function StaffNoticeLink({ credential, notice, back }: {
  credential: string;
  notice: string;
  back: () => void;
}) {
  const remote = useRemote<Target>(credential, '/api/client/staff-notices/' + notice);
  const target = remote.data;
  if (!target || remote.error || remote.loading) {
    return <Shell title="Рабочее уведомление" back={back}><RemoteState {...remote} /></Shell>;
  }
  if (target.category === 'SUPPORT') {
    const id = Number(target.subjectId);
    if (Number.isSafeInteger(id) && id > 0) {
      return <SupportShell credential={credential} clubId={target.clubId} initialTicketId={id} onExit={back} />;
    }
  }
  if (target.category === 'BOOKINGS' && target.nightId) {
    return <ClubCabinet credential={credential} id={target.clubId} back={back} open={back}
      reportDirty={() => undefined} reportPending={() => undefined}
      initialBooking={{ nightId: target.nightId, bookingId: target.subjectId }} />;
  }
  return <Shell title="Рабочее уведомление" back={back}><p>Карточка недоступна.</p></Shell>;
}
