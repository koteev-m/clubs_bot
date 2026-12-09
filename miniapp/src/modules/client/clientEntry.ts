export type InvitationKind = 'client' | 'manager';

const invitationParameter = /^(ci|cm)_([A-Za-z0-9_-]{43})$/;
const staffNoticeParameter = /^wn_([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

export function readStaffNoticeStart(value?: string | null) {
  return value?.match(staffNoticeParameter)?.[1];
}

/** Untrusted launch data chooses a screen only; the server checks the token and signed identity. */
export function readClientEntry(
  search: string,
  hash: string,
  sdkStartParam?: string,
) {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));
  const embedded = new URLSearchParams(fragment.get('tgWebAppData') ?? '');
  const candidates = [
    sdkStartParam,
    query.get('startapp'),
    query.get('tgWebAppStartParam'),
    fragment.get('tgWebAppStartParam'),
    embedded.get('start_param'),
  ].filter(Boolean);
  const invitation = candidates
    .map((value) => value?.match(invitationParameter))
    .find((match) => match != null);
  const invitationKind: InvitationKind | null = invitation
    ? invitation[1] === 'cm'
      ? 'manager'
      : 'client'
    : null;
  const staffNotice = [query.get('startapp'), query.get('tgWebAppStartParam'), ...candidates]
    .map(readStaffNoticeStart)
    .find(Boolean);
  return {
    ...(staffNotice ? { staffNotice } : {}),
    client:
      query.get('mode') === 'client' ||
      candidates.includes('client') ||
      Boolean(invitation || staffNotice),
    invitationKind,
    token: invitation?.[2] ?? null,
  };
}

/** Remove copied launch credentials from our address/history without modifying Telegram's SDK data. */
export function scrubClientLaunchUrl() {
  const url = new URL(window.location.href);
  for (const key of ['startapp', 'tgWebAppStartParam', 'initData', 'init_data'])
    url.searchParams.delete(key);
  const fragment = new URLSearchParams(url.hash.slice(1));
  for (const key of ['tgWebAppData', 'tgWebAppStartParam'])
    fragment.delete(key);
  url.hash = fragment.toString();
  if (url.searchParams.get('mode') !== 'cabinet') url.searchParams.set('mode', 'client');
  window.history.replaceState(window.history.state, '', url);
}
