import { describe, expect, it, vi } from 'vitest';
import { createClubRequestScope } from './clubRequestScope';
import { OnboardingError } from './onboarding.api';

const club = '/api/client/clubs/9';
const report = club + '/operations/reports';

describe('operational report reads and club request scope', () => {
  it('keeps the club scope and asks to recheck the profile when a POST report is missing', () => {
    const denied = vi.fn();
    const recheck = vi.fn();
    const cancel = vi.fn();
    const scope = createClubRequestScope('session', '9', denied, recheck);
    const ticket = scope.capture('session', report);
    scope.track(ticket, cancel);
    scope.reject(ticket, new OnboardingError(404, 'not_found'), report, 'POST');
    expect(recheck).toHaveBeenCalledOnce();
    expect(scope.current(ticket)).toBe(true);
    expect(denied).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    expect(scope.capture('session', '/api/client/clubs/10/operations/reports')).toBeUndefined();
    expect(scope.capture('another-session', report)).toBeUndefined();
  });

  it.each([
    [report, 'POST', 401],
    [club + '/profile', 'GET', 404],
    [club + '/operations/bookings/cancel', 'POST', 404],
  ] as const)('continues to fence %s %s after status %s', (path, method, status) => {
    const denied = vi.fn();
    const cancel = vi.fn();
    const scope = createClubRequestScope('session', '9', denied);
    const ticket = scope.capture('session', path);
    scope.track(ticket, cancel);
    scope.reject(ticket, new OnboardingError(status, 'result'), path, method);
    expect(scope.current(ticket)).toBe(false);
    expect(denied).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
  });
});
