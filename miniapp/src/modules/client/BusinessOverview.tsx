import { type ClubProfile } from './onboarding.types';
import { OperationalReportPanel } from './ClubOperatingReports';
import FinancialPeriodReports from './FinancialPeriodReports';

type Props = {
  credential: string;
  profile: ClubProfile;
  financialOnly?: boolean;
};

export default function BusinessOverview({
  credential,
  profile,
  financialOnly = false,
}: Props) {
  return (
    <>
      {!financialOnly && (
        <OperationalReportPanel key={profile.id} id={profile.id} credential={credential} />
      )}
      <FinancialPeriodReports
        key={profile.id}
        credential={credential}
        clubId={profile.id}
      />
    </>
  );
}
