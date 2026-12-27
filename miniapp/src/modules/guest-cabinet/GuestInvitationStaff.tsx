import './invitation-search.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTelegram } from '../../app/providers/TelegramProvider';
import { RemoteState } from '../client/OnboardingShared';
import { authorityLost } from '../client/onboarding.api';
import { useRemote } from '../client/onboarding.hooks';
import { localValue } from '../client/promo';
import { wallTimeOptions } from '../client/calendar';
import { errorStatus, guestApi } from './guest-api';
import { dates, nightHours } from './guest-format';
import { guestInvitationRoot, invitationError, InvitationDetails, type GuestInvitationCard, type GuestInvitationNight } from './GuestInvitations';

interface StaffInvitations {
  canIssue: boolean;
  canDeliver: boolean;
  canAdmit: boolean;
  nights?: GuestInvitationNight[];
  invitations: GuestInvitationCard[];
}

interface IssuedInvitation {
  invitation: GuestInvitationCard;
  link?: string;
  delivery?: 'delivered' | 'failed' | 'unconfirmed';
}

export function GuestInvitationStaff({ clubId, credential, promoterOnly = false, initialNight, onState }: {
  clubId: string; credential: string; promoterOnly?: boolean;
  initialNight?: string; onState?: (busy:boolean, dirty:boolean)=>void;
}) {
  const request = useMemo(() => guestApi(credential), [credential]);
  const webApp = useTelegram();
  const scope = promoterOnly ? '?scope=promoter' : '';
  const path = guestInvitationRoot + '/staff/clubs/' + clubId;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<IssuedInvitation>();
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [nightId, setNightId] = useState('');
  const [name, setName] = useState('');
  const [conditions, setConditions] = useState('');
  const [expiry, setExpiry] = useState('');
  const [adjustExpiry, setAdjustExpiry] = useState(false);
  const [telegram, setTelegram] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [consent, setConsent] = useState(false);
  const [notice, setNotice] = useState('');
  const actionLock = useRef(false);
  const pending = useRef(new Map<string, string>());
  const staffId = webApp.initDataUnsafe?.user?.id;
  const closeScanner = useRef<(() => void) | null>(null);

  const remote = useRemote<StaffInvitations>(credential, path + (search ? '/search' : '') + scope,
    search ? { query: search } : undefined, {
      retainOnFailure: true,
      retainOnForeground: true,
      onError: (reason) => {
        if (authorityLost(reason)) {
          setCreated(undefined);
          setNotice('');
        }
      },
    });
  const data = remote.data;
  const refresh = remote.refresh;
  const firstNight = useRef(true);
  const selected = data?.nights?.find(item => item.id === nightId);
  const dirty = Boolean(name.trim() || conditions.trim() || expiry || recipient || telegram || consent);
  useEffect(() => {
    if (!firstNight.current || !data?.nights?.length) return;
    firstNight.current = false;
    const start = data.nights.find(item=>item.id===initialNight) ?? (data.nights.length===1 ? data.nights[0] : undefined);
    if (start) setNightId(start.id);
  }, [data, initialNight]);
  useEffect(() => {
    onState?.(busy,dirty);
    return () => onState?.(false,false);
  }, [busy,dirty,onState]);
  useEffect(() => () => closeScanner.current?.(), []);

  const command = useCallback(async (url: string, body: object, label: string, onResult?: (result: IssuedInvitation) => void) => {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    let storageKey: string | undefined;
    try {
      storageKey = !url || url.endsWith('/reissue')
        ? await commandStorageKey(clubId, staffId, url, body)
        : undefined;
      const key = storageKey && pendingInvitationCommand(storageKey, pending.current);
      const result = await request<IssuedInvitation | GuestInvitationCard>(path + url + scope, { method: 'POST', data: body, key });
      if (storageKey) completeInvitationCommand(storageKey, pending.current);
      if ('invitation' in result) onResult?.(result);
      setNotice('status' in result && result.status === 'CORRECTED' ? 'Прежняя отметка входа отменена.' : label);
      refresh();
    } catch (reason) {
      const status = errorStatus(reason);
      if (storageKey && (status === 400 || status === 409)) completeInvitationCommand(storageKey, pending.current);
      setError(invitationError(reason));
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  }, [clubId, path, refresh, request, scope, staffId]);

  function scan() {
    closeScanner.current?.();
    function close() {
      webApp.offEvent('qrTextReceived', receive);
      webApp.offEvent('scanQrPopupClosed', close);
      closeScanner.current = null;
    }
    function receive(event: { data: string }) {
      close();
      webApp.closeScanQrPopup();
      void command('/scan', { token: event.data }, 'Вход отмечен');
    }
    closeScanner.current = close;
    webApp.onEvent('qrTextReceived', receive);
    webApp.onEvent('scanQrPopupClosed', close);
    webApp.showScanQrPopup({});
  }

  function issue() {
    const night = data?.nights?.find((item) => item.id === nightId);
    if (!night || !data?.canIssue || remote.stale || remote.loading || remote.error || busy) return;
    const [day, time] = expiry.split('T');
    const earlier = expiry ? wallTimeOptions(day, time, night.timezone) : [];
    if (expiry && earlier.length !== 1) {
      setError('Укажите однозначное время окончания в местном времени клуба.');
      return;
    }
    if (earlier[0] && Date.parse(earlier[0]) > Date.parse(night.endsAt)) {
      setError('Срок приглашения не может быть позже конца выбранной ночи.');
      return;
    }
    void command('', {
      nightId, name, conditions,
      ...(earlier[0] ? { earlierExpiry: earlier[0] } : {}),
      ...(telegram ? { sendTelegram: true, recipientTelegramId: recipient, recipientConsented: consent } : {}),
    }, 'Приглашение создано', (result) => {
      setCreated(result);
      setName('');
      setConditions('');
      setExpiry('');
      setAdjustExpiry(false);
      setRecipient('');
      setConsent(false);
    });
  }

  const searchBar = data && <form className="work-invitation-search" onSubmit={event => {
    event.preventDefault(); const value=query.trim();
    if (value===search) refresh(); else setSearch(value);
  }}>
    <input type="search" className="work-filter" aria-label="Найти гостя по имени или фамилии"
      placeholder="Имя или фамилия" maxLength={160} value={query} onChange={e=>setQuery(e.target.value)}/>
    <button className="ob-button" type="submit" disabled={busy}>Найти</button>
    {search && <button type="button" className="ob-button" disabled={busy} onClick={()=>{setQuery('');setSearch('')}}>Сбросить</button>}
  </form>;
  return <section className={promoterOnly?'work-invitations':'ob-card po-card'}>
    {!promoterOnly && <h2>Персональные приглашения</h2>}
    <RemoteState {...remote} />
    {error && <p role="alert">{error}{' '}<button className="ob-button" onClick={refresh}>Обновить</button></p>}
    {notice && <p role="status">{notice}</p>}
    {created?.link && <div className="ob-card">
      <label className="ob-field">Персональная ссылка <input readOnly value={created.link} onFocus={(event) => event.currentTarget.select()} /></label>
      <button className="ob-button" type="button" onClick={() => {
        void navigator.clipboard?.writeText(created.link!).then(
          () => setNotice('Ссылка скопирована'),
          () => setNotice('Выделите и скопируйте ссылку вручную.'),
        );
      }}>Скопировать ссылку</button>
      {created.delivery && <p>{created.delivery === 'delivered' ? 'Telegram принял сообщение.' : 'Доставка не подтверждена. Передайте ссылку гостю лично.'}</p>}
    </div>}
    {promoterOnly && searchBar}
    {data?.canIssue && (!promoterOnly || !search) && (data.nights?.length ? <form className={promoterOnly?'ob-fields ob-card po-card':'ob-fields'} onSubmit={(event) => { event.preventDefault(); issue(); }}>
      <h3>Новое приглашение</h3>
      {promoterOnly && <small className="work-muted">От своего имени · вне гостевого списка</small>}
      <label className="ob-field">Ночь <select required value={nightId} onChange={(event) => { setNightId(event.target.value); setExpiry(''); setAdjustExpiry(false); }}>
        <option value="">Выберите ночь</option>
        {data.nights.map((night) => <option key={night.id} value={night.id}>{night.title || 'Клубная ночь'} · {nightHours(night)}</option>)}
      </select></label>
      {selected && <small className="work-muted">Событие · {nightHours(selected)}</small>}
      <label className="ob-field">ФИО гостя <input required maxLength={160} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label className="ob-field">Условия <textarea maxLength={1000} value={conditions} onChange={(event) => setConditions(event.target.value)} /></label>
      {selected && <div className="invitation-deadline">
        {adjustExpiry ? <>
          <label className="ob-field">Приглашение действует до
            <input type="datetime-local" required value={expiry} max={localValue(selected.endsAt, selected.timezone)}
              onChange={(event) => setExpiry(event.target.value)} />
          </label>
          <small>Время клуба. Конец ночи · {dates(selected.endsAt, selected.timezone)}</small>
          <button type="button" className="ob-button" onClick={()=>{setExpiry(''); setAdjustExpiry(false);}}>До конца ночи</button>
        </> : <>
          <span>Приглашение действует до <strong>{dates(selected.endsAt, selected.timezone)}</strong> по времени клуба</span>
          <button type="button" className="ob-button" onClick={()=>{
            setExpiry(localValue(selected.endsAt, selected.timezone));
            setAdjustExpiry(true);
          }}>Указать более ранний срок</button>
        </>}
      </div>}
      {data.canDeliver && <>
        <label className="ob-field"><input type="checkbox" checked={telegram} onChange={(event) => setTelegram(event.target.checked)} /> Доставить в Telegram</label>
        {telegram && <>
          <label className="ob-field">Telegram ID известного гостя <input inputMode="numeric" pattern="[1-9][0-9]*" required value={recipient} onChange={(event) => setRecipient(event.target.value)} /></label>
          <label className="ob-field"><input type="checkbox" required checked={consent} onChange={(event) => setConsent(event.target.checked)} /> Гость согласен получить сообщение от клуба</label>
        </>}
      </>}
      <button className="ob-button po-primary" disabled={busy || !selected || !name.trim() || remote.stale || !!remote.error} type="submit">Создать приглашение</button>
    </form> : <p>Приглашение можно создать после подготовки клубной ночи.</p>)}
    {!promoterOnly && searchBar}
    {promoterOnly && data && <h2 className="work-row">{search?'Совпадения':'Выданные приглашения'} · {data.invitations.length}</h2>}
    {promoterOnly && search && dirty && <p className="po-notice">Черновик сохранён в форме. Сбросьте поиск, чтобы вернуться к нему.</p>}
    {data?.canAdmit && typeof webApp.showScanQrPopup === 'function' && <button className="ob-button" disabled={busy}
      onClick={scan}>Сканировать QR приглашения</button>}
    {data?.invitations.length === 0 && <p>{search ? 'Приглашения по этому имени не найдены.' : 'Приглашений пока нет.'}</p>}
    {data?.invitations.map((invite) => <article className="ob-card po-card" key={invite.id}>
      <InvitationDetails invite={invite} />
      {invite.canAdmit && <button className="ob-button" disabled={busy}
        onClick={() => void command('/' + invite.id + '/admit', {}, 'Вход отмечен')}>Отметить вход по ФИО</button>}
      {invite.readmitVersion && <button className="ob-button" disabled={busy}
        onClick={() => void command('/' + invite.id + '/readmit', { expectedVersion: invite.readmitVersion },
          'Повторный вход проверен и отмечен')}>Проверить и отметить вход заново по ФИО</button>}
      {invite.canRevoke && <button className="ob-button" disabled={busy}
        onClick={() => void command('/' + invite.id + '/revoke', {}, 'Приглашение отозвано')}>Отозвать</button>}
      {invite.canReissue && <button className="ob-button" disabled={busy}
        onClick={() => void command('/' + invite.id + '/reissue', {}, 'Старая ссылка аннулирована', setCreated)}>Перевыпустить ссылку</button>}
    </article>)}
    {!data && !error && <p role="status">Загружаем приглашения…</p>}
  </section>;
}

async function commandStorageKey(clubId: string, staffId: number | undefined, url: string, body: object) {
  const input = new TextEncoder().encode(JSON.stringify([url, body]));
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  const hash = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return staffId ? `guest-invitation:${clubId}:${staffId}:${hash}` : hash;
}

function pendingInvitationCommand(storageKey: string, pending: Map<string, string>) {
  const memory = pending.get(storageKey) ?? crypto.randomUUID();
  pending.set(storageKey, memory);
  if (!storageKey.startsWith('guest-invitation:')) return memory;
  try {
    const stored = sessionStorage.getItem(storageKey);
    if (stored) return stored;
    sessionStorage.setItem(storageKey, memory);
  } catch { /* The mounted staff screen still retains the command key. */ }
  return memory;
}

function completeInvitationCommand(storageKey: string, pending: Map<string, string>) {
  pending.delete(storageKey);
  if (!storageKey.startsWith('guest-invitation:')) return;
  try { sessionStorage.removeItem(storageKey); } catch { /* Storage may be disabled. */ }
}
