import { type CalendarView, validCalendarView } from './calendar';
import type { ClubProfile } from './onboarding.types';
import { useRemote } from './onboarding.hooks';
import { OnboardingError } from './onboarding.api';

export function useCalendarPreview(credential: string, profile?: ClubProfile) {
  return useRemote<CalendarView>(
    credential,
    profile ? '/api/client/clubs/' + profile.id + '/calendar' : null,
    undefined,
    {
      onSuccess: (view) => {
        if (
          !profile ||
          !validCalendarView(view, profile.id) ||
          view.timezone !== profile.timezone ||
          !Array.isArray(view.nights) ||
          !Array.isArray(view.invalidDates) ||
          view.nights.some(
            (night) =>
              !/^\d{4}-\d{2}-\d{2}$/.test(night.businessDate) ||
              !Number.isFinite(Date.parse(night.opensAt)) ||
              !Number.isFinite(Date.parse(night.closesAt)),
          )
        )
          throw new OnboardingError(404, 'not_found');
      },
    },
  );
}
