import SupportShell from '../support/pages/SupportShell';
import ClubCabinet from './ClubCabinet';
import { ClosedShiftDetail } from './FinancialPeriodReports';
import { RemoteState, Shell } from './OnboardingShared';
import { useRemote } from './onboarding.hooks';

type Target = {
  clubId: string;
  subjectId: string;
  category: 'BOOKINGS' | 'SUPPORT' | 'TABLES' | 'SHIFTS' | 'REPORTS' | 'TASKS';
  tableId?: string;
  history?: boolean;
  tableNumber?: string;
  event?: 'SEATED' | 'RELEASED' | 'LATE';
  businessDate?: string;
  timezone?: string;
  clubName?: string;
  shiftStatus?: 'DRAFT' | 'CLOSED';
  nightId?: string;
};

export default function StaffNoticeLink({ credential, notice, back }: {
  credential: string;
  notice: string;
  back: () => void;
}) {
  const remote = useRemote<Target>(credential, '/api/client/staff-notices/' + notice, undefined, {
    retainOnForeground: true,
  });
  const target = remote.data;
  if (!target || remote.error || remote.loading) {
    return <Shell title="Рабочее уведомление" back={back}><RemoteState {...remote} /></Shell>;
  }
  // Keep the form mounted during revalidation, but expose it only after fresh authorization.
  const guard = (card: React.ReactNode) => <>
    {remote.revalidating && <p role="status">Проверяем доступ…</p>}
    <div key={[target.clubId, target.category, target.subjectId, target.nightId].join('/')} hidden={remote.revalidating}>
      {card}
    </div>
  </>;
  const positive = (id: string) => /^[1-9]\d{0,18}$/.test(id);
  if (!positive(target.clubId)) return <Shell title="Рабочее уведомление" back={back}><p>Карточка недоступна.</p></Shell>;
  if (target.category === 'REPORTS' && target.shiftStatus === 'CLOSED' && positive(target.subjectId) && target.timezone) {
    return guard(<Shell title="Финансовый отчёт" subtitle={target.clubName} back={back}>
      <ClosedShiftDetail credential={credential} clubId={target.clubId} reportId={target.subjectId}
        timezone={target.timezone} fromNotice onBack={back}
        path={'/api/client/clubs/' + target.clubId + '/operations/financial-reports/' + target.subjectId} />
    </Shell>);
  }
  if (target.category === 'SHIFTS' && target.businessDate && ['DRAFT', 'CLOSED'].includes(target.shiftStatus ?? '')) {
    return guard(<Shell title="Состояние смены" subtitle={target.clubName} back={back}>
      <section className="po-card ob-card">
        <h2>{target.shiftStatus === 'CLOSED' ? 'Смена закрыта' : 'Смена открыта'}</h2>
        <p>Клубная ночь · {target.businessDate.split('-').reverse().join('.')}</p>
      </section>
    </Shell>);
  }
  if (target.category === 'TASKS' && positive(target.subjectId)) {
    return guard(<ClubCabinet credential={credential} id={target.clubId} back={back} open={back}
      reportDirty={() => undefined} reportPending={() => undefined} initialTask={target.subjectId} />);
  }
  if (target.category === 'TABLES' && target.history && target.businessDate && target.event) {
    const labels = { SEATED: 'Гости сели за стол', RELEASED: 'Стол освобождён', LATE: 'Гости пришли с опозданием' };
    return guard(<Shell title="Гости и столы" subtitle={target.clubName} back={back}>
      <section className="po-card ob-card">
        <h2>Стол №{target.tableNumber}</h2>
        <p>{labels[target.event]}</p>
        <p>Клубная ночь · {target.businessDate.split('-').reverse().join('.')}</p>
      </section>
    </Shell>);
  }
  if (target.category === 'TABLES' && target.tableId && target.nightId) {
    return guard(<ClubCabinet credential={credential} id={target.clubId} back={back} open={back}
      reportDirty={() => undefined} reportPending={() => undefined}
      initialTable={{ nightId: target.nightId, tableId: target.tableId }} />);
  }
  if (target.category === 'SUPPORT') {
    const id = Number(target.subjectId);
    if (Number.isSafeInteger(id) && id > 0) {
      return guard(<SupportShell credential={credential} clubId={target.clubId}
        initialTicketId={id} noticeRead={target} onExit={back} />);
    }
  }
  if ((target.category === 'BOOKINGS' || target.category === 'TABLES') && target.nightId) {
    return guard(<ClubCabinet credential={credential} id={target.clubId} back={back} open={back}
      reportDirty={() => undefined} reportPending={() => undefined}
      initialBooking={{ nightId: target.nightId, bookingId: target.subjectId }} />);
  }
  return <Shell title="Рабочее уведомление" back={back}><p>Карточка недоступна.</p></Shell>;
}
