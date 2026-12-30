import { useLayoutEffect, useRef, useState } from 'react';
import { onboardingRequest, type ClientAuthorityFailure } from './onboarding.api';
import './staff-card.css';

export type Photo = { version: string; image: string };
export type Thumbnails = Record<string, Photo>;
export type StaffScope = { credential: string; club: string };
type StaffName = { recipientLabel?: string | null; username?: string | null; displayName?: string | null };
type Picture = { name: string; bytes?: string; large?: boolean };

export const staffPath = (club: string) => '/api/client/clubs/' + club + '/staff-card';

// No URLs, persistent cache, file names or credentials are carried into React keys or the DOM.
export function StaffAvatar({ name, bytes, large = false }: Picture) {
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => setFailed(false), [bytes]);
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => Array.from(s)[0])
    .join('')
    .toLocaleUpperCase();
  return (
    <span aria-hidden className={'sc-avatar' + (large ? ' sc-large' : '')}>
      {bytes && !failed ? (
        <img
          alt=""
          draggable={false}
          onError={() => setFailed(true)}
          src={'data:image/jpeg;base64,' + bytes}
        />
      ) : (
        initials || '—'
      )}
    </span>
  );
}

export function listenStaffVisibility(credential: string, change: (visible: boolean) => void) {
  let revoked = false;
  const hide = () => change(false);
  const focus = () => change(!revoked && !document.hidden);
  const lost = (event: Event) => {
    const detail = (event as CustomEvent<ClientAuthorityFailure>).detail;
    if (detail?.credential && detail.credential !== credential) return;
    revoked = true;
    hide();
  };
  document.addEventListener('visibilitychange', focus);
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', focus);
  window.addEventListener('client-authority-lost', lost);
  return () => {
    document.removeEventListener('visibilitychange', focus);
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('pageshow', focus);
    window.removeEventListener('client-authority-lost', lost);
  };
}

// One optional batch after the roster is readable. A detail view asks the server
// for that exact assignment and revision again. It never uses the preceding preview.
function useStaffRead<T>(
  { credential, club }: StaffScope,
  key?: string,
  assignment?: string,
  onUnavailable?: () => void,
) {
  const [snapshot, setSnapshot] = useState<{
    credential: string;
    club: string;
    key: string;
    assignment?: string;
    value: T;
  }>();
  const request = useRef<AbortController>();
  useLayoutEffect(() => {
    function update(visible: boolean) {
      request.current?.abort();
      setSnapshot(undefined);
      if (!key || !visible) return;
      const pending = new AbortController();
      request.current = pending;
      const { signal } = pending;
      const body = assignment ? { action: 'portrait', assignment, version: key } : { action: 'list' };
      void onboardingRequest<T>(credential, staffPath(club), { body, signal, redirect: 'error' })
        .then((value) => {
          if (!signal.aborted && !document.hidden) setSnapshot({ credential, club, key, assignment, value });
        })
        .catch(() => {
          if (!signal.aborted) {
            setSnapshot(undefined);
            onUnavailable?.();
          }
        });
    }
    update(!document.hidden);
    const stop = listenStaffVisibility(credential, update);
    return () => {
      stop();
      request.current?.abort();
    };
  }, [credential, club, key, assignment, onUnavailable]);
  return snapshot &&
    snapshot.credential === credential &&
    snapshot.club === club &&
    snapshot.assignment === assignment &&
    snapshot.key === key
    ? snapshot.value
    : undefined;
}

export function useStaffThumbnails(credential: string, club: string, version?: string) {
  return useStaffRead<Thumbnails>({ credential, club }, version);
}

export function StaffPortrait({
  identity,
  name,
  assignment,
  version,
  onUnavailable,
  ...scope
}: StaffScope & {
  identity: StaffName;
  name: string;
  assignment?: string;
  version?: string;
  onUnavailable?: () => void;
}) {
  const photo = useStaffRead<Photo>(scope, assignment ? version : undefined, assignment, onUnavailable);
  return (
    <div className="sc-person">
      <StaffAvatar bytes={photo?.image} name={name} large />
      <div>
        <strong>{name}</strong>
        {identity.displayName && identity.displayName !== name && <span>{identity.displayName}</span>}
        {identity.username && <span>@{identity.username}</span>}
      </div>
    </div>
  );
}
