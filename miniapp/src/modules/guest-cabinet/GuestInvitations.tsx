import { useEffect, useMemo, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { dates, nightHours } from './guest-format';
import { errorStatus, guestApi, guestError } from './guest-api';

export const guestInvitationRoot = '/api/guest-cabinet-invitations';

export interface GuestInvitationNight {
  id: string;
  date: string;
  title?: string | null;
  timezone: string;
  startsAt: string;
  endsAt: string;
}

export interface GuestInvitationCard {
  id: string;
  name: string;
  club: string;
  conditions: string;
  status: keyof typeof statusNames;
  expiresAt: string;
  night: GuestInvitationNight;
  qr?: string;
  canRevoke?: boolean;
  canReissue?: boolean;
  canAdmit?: boolean;
  readmitVersion?: string;
}

const statusNames = {
  ISSUED: 'Ожидает принятия',
  ACCEPTED: 'Принято',
  USED: 'Вход отмечен',
  CORRECTED: 'Отметка входа отменена',
  REVOKED: 'Отозвано',
  EXPIRED: 'Срок истёк',
};

export function invitationError(reason: unknown, link = false) {
  if (errorStatus(reason) === 404 && link) return 'Приглашение недоступно. Возможно, срок истёк или ссылка была заменена.';
  if (errorStatus(reason) === 409) return 'Действие сейчас недоступно. Обновите список и проверьте срок приглашения.';
  return guestError(reason);
}

export function InvitationDetails({ invite, guest = false, checkExpiry = false }: {
  invite: GuestInvitationCard; guest?: boolean; checkExpiry?: boolean;
}) {
  return <>
    <h2>{invite.night.title || 'Клубная ночь'}</h2>
    <p className="gc-muted">{invite.club} · {nightHours(invite.night)}</p>
    <p>{invite.name} · <span className="gc-status">{statusNames[invite.status]}</span></p>
    {invite.conditions && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{invite.conditions}</p>}
    {(invite.status === 'ACCEPTED' || invite.status === 'ISSUED') &&
      <p className="gc-muted">До {dates(invite.expiresAt, invite.night.timezone)}</p>}
    {guest && invite.status === 'ACCEPTED' && (checkExpiry
      ? <p role="status">Проверьте срок приглашения. Обновите статус или уточните у сотрудника по имени.</p>
      : <p className="gc-muted">{invite.qr ? 'На входе покажите QR-код или назовите имя из приглашения.'
        : 'На входе назовите имя из приглашения.'}</p>)}
  </>;
}

export function GuestInvitations({ clubId, credential, token, enabled = true, now }: {
  clubId: string;
  credential: string;
  token?: string;
  enabled?: boolean;
  now: number;
}) {
  const request = useMemo(() => guestApi(credential), [credential]);
  const path = guestInvitationRoot + '/clubs/' + clubId;
  const [items, setItems] = useState<GuestInvitationCard[]>();
  const [preview, setPreview] = useState<GuestInvitationCard>();
  const [error, setError] = useState('');
  const [linkError, setLinkError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [shownQr, setShownQr] = useState('');
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setError('');
    setItems(undefined);
    setShownQr('');
    void request<{ invitations: GuestInvitationCard[] }>(path, { signal: controller.signal }).then(
      (result) => { if (!controller.signal.aborted) setItems(result.invitations); },
      (reason) => {
        if (controller.signal.aborted) return;
        setItems(undefined);
        setError(invitationError(reason));
      },
    );
    return () => controller.abort();
  }, [enabled, request, path, refresh]);
  useEffect(() => {
    if (!enabled) return;
    setPreview(undefined);
    setLinkError('');
    if (!token) return;
    const controller = new AbortController();
    void request<GuestInvitationCard>(path + '/resolve', {
      method: 'POST', data: { token }, signal: controller.signal,
    }).then(
      (result) => { if (!controller.signal.aborted) setPreview(result); },
      (reason) => { if (!controller.signal.aborted) setLinkError(invitationError(reason, true)); },
    );
    return () => controller.abort();
  }, [enabled, request, path, token, refresh]);

  async function accept() {
    if (!token || busy) return;
    setBusy(true);
    setLinkError('');
    try {
      const accepted = await request<GuestInvitationCard>(path + '/accept', { method: 'POST', data: { token } });
      setPreview(undefined);
      setItems((list) => [accepted, ...(list ?? []).filter((item) => item.id !== accepted.id)]);
      setRefresh((value) => value + 1);
    } catch (reason) {
      setLinkError(invitationError(reason, true));
    } finally {
      setBusy(false);
    }
  }

  return <>
    {linkError && <p className="gc-error" role="alert">{linkError}</p>}
    {preview?.status === 'ISSUED' && <section className="gc-card">
      <InvitationDetails invite={preview} />
      <button className="gc-primary" disabled={busy} onClick={() => void accept()}>Принять приглашение</button>
    </section>}
    {error && <section className="gc-card"><p role="alert">{error}</p>
      <button className="gc-secondary" onClick={() => setRefresh((value) => value + 1)}>Повторить</button></section>}
    {items === undefined && !error && <p role="status">Загружаем приглашения…</p>}
    {items?.length === 0 && !preview && <section className="gc-card">
      <h2>Своих приглашений пока нет</h2>
      <p className="gc-muted">Когда клуб пришлёт персональную ссылку, откройте её и примите приглашение.</p>
    </section>}
    {Boolean(items?.length) && <button className="gc-back"
      onClick={() => { setShownQr(''); setRefresh((value) => value + 1); }}>Обновить статус</button>}
    {items?.map(invite => {
      const verify = !(Date.parse(invite.expiresAt) > now);
      return <section className="gc-card gc-invitation" key={invite.id}>
      <InvitationDetails invite={invite} guest checkExpiry={verify} />
      {invite.status === 'ACCEPTED' && enabled && !verify && invite.qr && <>
        <button className="gc-secondary" aria-expanded={shownQr === invite.id}
          onClick={e => {
            const card = e.currentTarget.closest('section');
            if (invite.id !== shownQr) requestAnimationFrame(() => card?.querySelector('canvas')?.scrollIntoView({ block: 'center' }));
            setShownQr(id => id === invite.id ? '' : invite.id);
          }}>
          {shownQr === invite.id ? 'Скрыть QR' : 'Показать QR для входа'}
        </button>
        {shownQr === invite.id && <p className="gc-invite-qr">
          <QRCodeCanvas value={invite.qr} size={176} includeMargin title="QR персонального приглашения" />
        </p>}
      </>}
    </section>;
    })}
  </>;
}
