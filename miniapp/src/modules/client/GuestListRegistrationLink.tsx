import { useEffect, useRef, useState } from 'react';
import { CommandState, RemoteState } from './OnboardingShared';
import { useCommand, useRemote } from './onboarding.hooks';

type Link = { id?: string; link?: string; conditions?: string };

export function GuestListRegistrationLink({ credential, path, editable, onPending, onDirty }: {
  onDirty?:(value:boolean)=>void;
  credential: string;
  path: string;
  editable: boolean;
  onPending: (busy: boolean) => void;
}) {
  const [conditions, setConditions] = useState('');
  const [message, setMessage] = useState('');
  useEffect(()=>{onDirty?.(Boolean(conditions.trim()));return ()=>onDirty?.(false)},[conditions,onDirty]);
  const outcome = useRef<HTMLDivElement>(null);
  const remote = useRemote<Link>(credential, path);
  const command = useCommand<Link>(credential);
  const link = remote.data;

  useEffect(() => {
    onPending(command.blocked);
    return () => onPending(false);
  }, [command.blocked, onPending]);

  useEffect(() => {
    if (command.unknown || command.error) outcome.current?.focus();
  }, [command.unknown, command.error]);

  function change(body: object) {
    setMessage('');
    command.run(path, body, () => {
      setConditions('');
      remote.refresh();
    });
  }

  return <section className="po-card ob-card promoter-form" id="promo-register">
    <h2>Самостоятельная запись</h2>
    <RemoteState {...remote} />
    {link?.id && <>
      {link.link ? <label className="ob-field"><span>Ссылка для гостей</span>
        <input value={link.link} readOnly onFocus={(event) => event.currentTarget.select()} />
      </label> : <p>Ссылку нельзя скопировать. Закройте запись, чтобы создать новую ссылку.</p>}
      {link.conditions && <p>{link.conditions}</p>}
      <div className="cm-actions">
        {link.link && <button className="ob-button" type="button" onClick={() => {
          if (!navigator.clipboard) { setMessage('Выделите и скопируйте ссылку вручную.'); return; }
          void navigator.clipboard.writeText(link.link!).then(
            () => setMessage('Ссылка скопирована.'),
            () => setMessage('Выделите и скопируйте ссылку вручную.'),
          );
        }}>Скопировать ссылку</button>}
        <button className="ob-button" type="button" disabled={command.blocked} onClick={() => {
          if (window.confirm('Закрыть запись по ссылке? Выданные приглашения сохранятся.')) {
            change({ action: 'close', id: link.id });
          }
        }}>Закрыть запись</button>
      </div>
    </>}
    {link && !link.id && editable && <>
      <label className="ob-field"><span>Условия входа</span>
        <textarea value={conditions} maxLength={1000} onChange={(event) => setConditions(event.target.value)} />
      </label>
      <button type="button" className="ob-button po-primary" disabled={command.blocked}
        onClick={() => change({ action: 'open', conditions })}>Создать ссылку</button>
    </>}
    {message && <p role="status">{message}</p>}
    <div ref={outcome} tabIndex={-1} hidden={!command.saving && !command.unknown && !command.error && !command.success}>
      <CommandState command={command} />
    </div>
  </section>;
}
