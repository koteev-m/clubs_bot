import { when } from '../client/promo';
import { useEffect, useState } from 'react';
import { ShowcaseNightDetails, ShowcasePicture, publishedNight } from './GuestShowcaseMedia';
import { InvitationDetails, type GuestInvitationCard } from './GuestInvitations';
import { errorCode, errorStatus, guestError, type guestApi, type Night } from './guest-api';

type Registration = { status?: GuestInvitationCard['status']; until?:string; cutoff?:string; full?:boolean; addressed?:boolean; club: string; promoter: string; conditions: string; registered: boolean; night: Night };

export function GuestRegistration({ request, club, credential, token, name, enabled, invitations }: {
  request: ReturnType<typeof guestApi>;
  club: string;
  credential: string;
  token: string;
  name: string;
  enabled: boolean;
  invitations: () => void;
}) {
  const [value, setValue] = useState(name);
  const [data, setData] = useState<Registration>();
  const [accepted, setAccepted] = useState<GuestInvitationCard>();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const [full, setFull] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const path = '/api/guest-list-registration/clubs/' + club;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setFailure('');
    setFull(false);
    setData(undefined);
    void request<Registration>(path + '/preview', { method: 'POST', data: { token }, signal: controller.signal }).then(
      (response) => { if (!controller.signal.aborted) setData(response); },
      (error) => {
        if (!controller.signal.aborted) {
          setData(undefined);
          setFailure(errorCode(error)==='invalid_transition' ? 'Запись закрыта. Принятые приглашения остаются в кабинете.' :
            errorStatus(error) === 404 ? 'Запись по ссылке недоступна.' : guestError(error));
        }
      },
    );
    return () => controller.abort();
  }, [enabled, request, path, token, attempt]);

  async function register() {
    if (pending || !enabled || !data || !value.trim()) return;
    setPending(true);
    setFailure('');
    try {
      setAccepted(await request<GuestInvitationCard>(path + '/confirm', {
        method: 'POST', data: { token, name: value.trim() },
      }));
    } catch (error) {
      if (errorStatus(error) === 404) setData(undefined);
      if (errorCode(error) === 'guest_list_full') {
        setFull(true);
        setFailure('Места по этому списку закончились.');
      } else {
        setFailure(errorStatus(error) === 404 ? 'Запись по ссылке закрыта или недоступна.' :
          errorStatus(error) === 400 ? 'Проверьте имя и фамилию.' : guestError(error));
      }
    } finally {
      setPending(false);
    }
  }

  if (accepted) return <section className="gc-card">
    <h2>{accepted.status==='ACCEPTED'?'Вы в списке':'Ваше приглашение'}</h2>
    {data && <p>Приглашает {data.promoter}</p>}
    <p role="status">Приглашение доступно в гостевом кабинете.</p>
    <InvitationDetails invite={accepted} guest />
    <button className="gc-primary" onClick={invitations}>Мои приглашения</button>
  </section>;

  const poster = data && publishedNight(data.night, { clubId: club, credential })?.poster;
  return <>
    {failure && <section className="gc-card" role="alert">
      <p>{failure}</p>
      {!data && <button className="gc-secondary" onClick={() => setAttempt((value) => value + 1)}>Проверить ссылку</button>}
    </section>}
    {!data && !failure && <p className="gc-muted" role="status">Проверяем ссылку…</p>}
    {data && <>
      <ShowcaseNightDetails night={data.night} title={data.night.title || 'Клубная ночь'} summary={data.night.description ?? undefined} showTableAction={false}
        poster={poster && <ShowcasePicture image={poster} className="gs-poster" />} />
      <section className="gc-card">
        <p>{data.club}</p>
        {!data.registered && <p>Приглашает {data.promoter}</p>}
        {data.addressed && <p>Именное приглашение · место зарезервировано</p>}
        {data.cutoff && <p>Запись до {when(data.cutoff,data.night.timezone)}</p>}
        {data.until && <p>Вход по списку до {when(data.until,data.night.timezone)}</p>}
        {data.conditions && <strong>Условия входа</strong>}
        {data.conditions && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{data.conditions}</p>}
        {data.registered
          ? <><p>{data.status==='EXPIRED'?'Срок вашего приглашения истёк.':
            data.status==='REVOKED'?'Приглашение отозвано.':data.status==='USED'?'Ваш вход уже отмечен.':
            'На эту ночь у вас уже есть регистрация.'}</p>
            <button className="gc-primary" onClick={invitations}>Мои приглашения</button></>
          : data.full ? <p>Места по этому списку закончились.</p> : !full && <form onSubmit={(event) => { event.preventDefault(); void register(); }}>
            <label>Имя и фамилия
              <input value={value} onChange={(event) => setValue(event.target.value)} maxLength={80} required disabled={pending} />
            </label>
            <button className="gc-primary" style={{scrollMarginBottom: 'calc(90px + var(--gc-nav-bottom-inset, 8px))'}} disabled={!value.trim() || !enabled || pending}>
              {pending ? 'Записываем…' : 'Записаться и получить приглашение'}
            </button>
          </form>}
      </section>
    </>}
  </>;
}
