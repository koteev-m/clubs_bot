import { useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { Camera, LockKeyhole } from 'lucide-react';
import { OnboardingError, onboardingRequest } from './onboarding.api';
import { businessRoleNames, type ManagerRole } from './onboarding.types';
import { listenStaffVisibility, staffPath, StaffAvatar, type StaffScope } from './StaffPortrait';
import StaffPhotoPicker, { pictureHelp, sourceLimit } from './StaffPhotoPicker';

type OwnCard = {
  name?: string;
  username?: string;
  club: string;
  version: string;
  scope: string;
  image?: string;
  assignments: { role: ManagerRole; positionTitle?: string }[];
};
const duties = { ...businessRoleNames, ENTRANCE_MANAGER: 'Входная группа', FINANCE_MANAGER: 'Финансы' };

export function MyStaffCard({
  credential,
  club,
  back,
  reportPending,
}: StaffScope & {
  back: MutableRefObject<(() => boolean) | undefined>;
  reportPending: (flag: boolean) => void;
}) {
  const [card, setCard] = useState<OwnCard>();
  const [file, setFile] = useState<File>();
  const [remove, setRemove] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [epoch, reload] = useState(0);
  const task = useRef<AbortController>();
  const pending = useRef(false);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    function refresh(visible: boolean) {
      task.current?.abort();
      pending.current = false;
      reportPending(false);
      setBusy(false);
      setFile(undefined);
      setRemove(false);
      setFailed(!visible && !document.hidden);
      setNotice('');
      setCard(undefined);
      if (!visible) return;
      const current = new AbortController();
      task.current = current;
      const { signal } = current;
      void onboardingRequest<OwnCard>(credential, staffPath(club), {
        body: { action: 'mine' },
        signal,
        redirect: 'error',
      })
        .then((data) => {
          if (!signal.aborted && !document.hidden) setCard(data);
        })
        .catch(() => {
          if (!signal.aborted) setFailed(true);
        });
    }
    refresh(!document.hidden);
    const off = listenStaffVisibility(credential, refresh);
    return () => {
      off();
      task.current?.abort();
      reportPending(false);
    };
  }, [club, credential, epoch, reportPending]);

  function cancel() {
    setFile(undefined);
    setRemove(false);
    setNotice('');
  }
  useLayoutEffect(() => {
    back.current = () => {
      if (pending.current) return true;
      if (!file && !remove) return false;
      cancel();
      return true;
    };
    return () => {
      back.current = undefined;
    };
  }, [back, file, remove]);

  async function change(image?: string) {
    if (!card || pending.current || document.hidden) return;
    pending.current = true;
    const current = new AbortController();
    task.current?.abort();
    task.current = current;
    const { signal } = current;
    reportPending(true);
    setBusy(true);
    setNotice('');
    const request = (body: object) =>
      onboardingRequest<OwnCard>(credential, staffPath(club), { body, signal, redirect: 'error' });
    try {
      const data = await request({
        action: image ? 'save' : 'remove',
        version: card.version,
        scope: card.scope,
        image,
      });
      if (!signal.aborted) {
        setCard(data);
        setNotice(image ? 'Фото сохранено' : 'Фото удалено');
      }
    } catch (error) {
      if (signal.aborted) return;
      setCard(undefined);
      const reason =
        error instanceof OnboardingError && error.status === 409
          ? 'Карточка изменилась.'
          : error instanceof OnboardingError && [400, 413, 415].includes(error.status)
            ? 'Фото не принято. ' + pictureHelp
            : image
              ? 'Ответ о сохранении не получен.'
              : 'Ответ об удалении не получен.';
      try {
        const actual = await request({ action: 'mine' });
        if (!signal.aborted) {
          setCard(actual);
          setNotice(reason + ' Вот текущее состояние. Проверьте его перед изменениями.');
        }
      } catch {
        if (!signal.aborted) {
          setNotice('Не удалось подтвердить результат. Проверьте карточку ещё раз.');
          setFailed(true);
        }
      }
    } finally {
      if (!signal.aborted) {
        setFile(undefined);
        setRemove(false);
        setBusy(false);
        pending.current = false;
        reportPending(false);
      }
    }
  }

  function choose(selected?: File) {
    if (!selected) return;
    if (selected.size > sourceLimit || !['image/png', 'image/jpeg'].includes(selected.type)) {
      setNotice('Выберите другой снимок. ' + pictureHelp);
      return;
    }
    setNotice('');
    setFile(selected);
  }

  const name = card?.name || (card?.username ? '@' + card.username : 'Сотрудник');
  return (
    <section className="sc-mine" aria-busy={busy}>
      {notice && (
        <p role="status" className="sc-message">
          {notice}
        </p>
      )}
      {failed ? (
        <>
          <p role="alert">Карточка недоступна. Проверьте связь и доступ к клубу.</p>
          <button className="ob-button" onClick={() => reload((v) => v + 1)} type="button">
            Проверить карточку
          </button>
        </>
      ) : !card ? (
        <p role="status">Проверяем карточку…</p>
      ) : file ? (
        <StaffPhotoPicker
          file={file}
          disabled={busy}
          save={(value) => void change(value)}
          replacing={!!card.image}
          cancel={cancel}
        />
      ) : (
        <>
          <div className="sc-person sc-own">
            <StaffAvatar name={name} bytes={card.image} large />
            <div>
              <strong>{name}</strong>
              {card.username && name !== '@' + card.username && <span>@{card.username}</span>}
              <span>
                {[...new Set(card.assignments.map((row) => row.positionTitle || duties[row.role]))].join(
                  ' · ',
                )}
              </span>
            </div>
          </div>
          {remove ? (
            <section className="sc-pick">
              <h2>Удалить фото в клубе «{card.club}»?</h2>
              <p>Вместо снимка будут инициалы. В других клубах ничего не изменится.</p>
              <button type="button" className="sc-delete" disabled={busy} onClick={() => void change()}>
                Да, удалить фото
              </button>
              <button type="button" className="ob-button" disabled={busy} onClick={cancel}>
                Отменить
              </button>
            </section>
          ) : (
            <>
              <p className="sc-explain">
                <LockKeyhole aria-hidden size={18} />
                Фото увидите вы и те, кто управляет вашей карточкой в клубе «{card.club}». Гостям оно не
                показывается.
              </p>
              <div className="sc-buttons">
                <input
                  ref={input}
                  type="file"
                  hidden
                  accept="image/jpeg,image/png"
                  aria-label="Файл фотографии"
                  onChange={(e) => {
                    choose(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <button
                  className="ob-button sc-action"
                  type="button"
                  disabled={busy}
                  onClick={() => input.current?.click()}
                >
                  <Camera aria-hidden size={18} />
                  {card.image ? 'Заменить фото' : 'Добавить фото'}
                </button>
                {card.image && (
                  <button
                    type="button"
                    className="sc-delete"
                    disabled={busy}
                    onClick={() => {
                      setNotice('');
                      setRemove(true);
                    }}
                  >
                    Удалить
                  </button>
                )}
              </div>
              <p className="sc-hint">Фото по желанию. {pictureHelp}</p>
              <section className="sc-roles">
                <h2>Мои назначения</h2>
                {card.assignments.map(({ role, positionTitle }, index) => (
                  <p key={role + index}>
                    <b>{duties[role]}</b>
                    {positionTitle && positionTitle !== duties[role] && <span>{positionTitle}</span>}
                  </p>
                ))}
              </section>
            </>
          )}
        </>
      )}
    </section>
  );
}
