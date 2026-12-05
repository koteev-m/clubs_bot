import { type ClubProfile } from './onboarding.types';
import { useRemote } from './onboarding.hooks';
import { RemoteState } from './OnboardingShared';
import { OnboardingError } from './onboarding.api';
import FinancialPeriodReports from './FinancialPeriodReports';

type Metrics = {
  clubId: string;
  nights: {
    businessDate: string;
    bookings: number | null;
    checkins: number | null;
  }[];
};
type Props = {
  credential: string;
  profile: ClubProfile;
  financialOnly?: boolean;
};

const counter = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export default function BusinessOverview({
  credential,
  profile,
  financialOnly = false,
}: Props) {
  return (
    <>
      {!financialOnly && (
        <NightOverview credential={credential} profile={profile} />
      )}
      <FinancialPeriodReports
        key={profile.id}
        credential={credential}
        clubId={profile.id}
      />
    </>
  );
}

function NightOverview({ credential, profile }: Props) {
  const path = '/api/client/clubs/' + profile.id + '/business-overview';
  const remote = useRemote<Metrics>(credential, path, undefined, {
    retainOnForeground: true,
    retainOnFailure: true,
    onSuccess: (view) => {
      if (
        view.clubId !== profile.id ||
        !Array.isArray(view.nights) ||
        !view.nights.every(
          (night) =>
            /^\d{4}-\d{2}-\d{2}$/.test(night.businessDate) &&
            ((counter(night.checkins) && counter(night.bookings)) ||
              (night.checkins === null && night.bookings === null)),
        )
      ) {
        throw new OnboardingError(503, 'invalid_response');
      }
    },
  });
  if (!remote.data || remote.data.nights.length === 0) return <RemoteState {...remote} />;
  return (
    <section className="po-card ob-card">
      <h2>Брони и посещения за последние ночи</h2>
      <RemoteState {...remote} />
      {remote.data.nights.map((night) => (
        <div key={night.businessDate}>
          <h3>{night.businessDate.split('-').reverse().join('.')}</h3>
          {night.bookings === null ? (
            <p>Данные о бронях и посещениях недоступны.</p>
          ) : (
            <>
              <p>Подтверждённые брони и посадки: {night.bookings}</p>
              <p>Отметки о входе: {night.checkins}</p>
            </>
          )}
        </div>
      ))}
    </section>
  );
}
