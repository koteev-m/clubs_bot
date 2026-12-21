import { useEffect, useState } from 'react';
import { Network } from 'lucide-react';
import { authorityLost, OnboardingError } from './onboarding.api';
import { useCommand, useRemote } from './onboarding.hooks';
import {
  CommandState,
  Field,
  RemoteState,
  Shell,
  useTelegramClosingConfirmation,
  useUnsavedChanges,
} from './OnboardingShared';
import type { OnboardingContext } from './onboarding.types';

interface NetworkName {
  id: string;
  name: string;
  nameVersion: string;
}

export default function NetworkProfile({
  credential,
  id,
  back,
  reportDirty,
  reportPending,
}: {
  credential: string;
  id: string;
  back: () => void;
  reportDirty: (dirty: boolean) => void;
  reportPending: (pending: boolean) => void;
}) {
  const path = '/api/client/clients/' + id;
  const [draft, setDraft] = useState<{ name: string; version: string }>();
  const [saved, setSaved] = useState<NetworkName>();
  const remote = useRemote<OnboardingContext>(
    credential,
    path + '/onboarding',
    undefined,
    {
      retainOnForeground: true,
      retainOnFailure: true,
    },
  );
  const command = useCommand<NetworkName>(credential);
  const current = remote.data;
  const owner =
    current?.id === id &&
    current.businessOwner === true &&
    current.nameVersion &&
    /^[1-9]\d*$/.test(current.nameVersion) &&
    !authorityLost(command.error);
  const denied = Boolean(
    (current && !owner) ||
      authorityLost(remote.error) ||
      authorityLost(command.error),
  );
  const blocked = !denied && command.blocked;
  const leave = useUnsavedChanges(!denied && Boolean(draft), reportDirty);
  useTelegramClosingConfirmation(!denied && (Boolean(draft) || blocked));
  useEffect(() => {
    reportPending(blocked);
    return () => reportPending(false);
  }, [blocked, reportPending]);
  useEffect(() => {
    if (denied) {
      setDraft(undefined);
      setSaved(undefined);
    }
  }, [denied]);
  const latest: NetworkName | undefined =
    owner && current?.nameVersion
      ? saved && BigInt(saved.nameVersion) > BigInt(current.nameVersion)
        ? saved
        : { id, name: current.name, nameVersion: current.nameVersion }
      : undefined;
  const name = draft?.name ?? latest?.name ?? '';
  const conflict =
    Boolean(draft && latest && draft.version !== latest.nameVersion) ||
    (command.error instanceof OnboardingError &&
      command.error.code === 'version_conflict');
  const disabled =
    blocked ||
    remote.loading ||
    remote.stale ||
    Boolean(remote.error) ||
    conflict;
  const canSave =
    latest &&
    !disabled &&
    name.trim() &&
    (latest.nameVersion === '1' || name.trim() !== latest.name);
  const refresh = () => {
    if (blocked || !leave()) return;
    setDraft(undefined);
    command.reset();
    remote.refresh();
  };
  return (
    <Shell
      title="Название сети"
      subtitle="Кабинет владельца бизнеса"
      backDisabled={blocked}
      back={() => {
        if (!blocked && leave()) back();
      }}
    >
      <RemoteState {...remote} />
      {denied && (
        <p role="alert" className="po-notice">
          Изменить название может только действующий владелец этой сети.
        </p>
      )}
      {!denied && latest && (
        <section className="po-card ob-card">
          <form
            className="ob-fields"
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSave) return;
              const version = draft?.version ?? latest.nameVersion;
              command.run(
                path + '/profile',
                { name: name.trim(), expectedVersion: version },
                (result) => {
                  if (
                    result?.id !== id ||
                    !/^[1-9]\d*$/.test(result.nameVersion) ||
                    BigInt(result.nameVersion) <= BigInt(version) ||
                    typeof result.name !== 'string' ||
                    !result.name.trim()
                  )
                    throw new OnboardingError(502, 'invalid_response');
                  setSaved(result);
                  setDraft(undefined);
                  remote.refresh();
                },
                'PATCH',
              );
            }}
          >
            <h2 className="cm-network-name">
              <Network size={19} aria-hidden="true" />{' '}
              <span>{latest.name}</span>
            </h2>
            <p className="po-muted">
              После сохранения гости увидят название в каталоге сети. Названия
              заведений и ссылки останутся прежними.
            </p>
            <Field label="Название сети">
              <input
                value={name}
                required
                maxLength={255}
                disabled={blocked || conflict}
                onChange={(event) => {
                  const value = event.target.value;
                  command.reset();
                  setDraft(
                    value === latest.name
                      ? undefined
                      : { name: value, version: latest.nameVersion },
                  );
                }}
              />
            </Field>
            {!name.trim() && <p role="alert">Введите название сети.</p>}
            <button className="po-primary" disabled={!canSave}>
              Сохранить название
            </button>
          </form>
          {conflict && !blocked && (
            <div className="po-notice" role="alert">
              Название уже изменилось. Обновите данные перед новой правкой.
              <button type="button" className="ob-button" onClick={refresh}>
                Загрузить актуальное название
              </button>
            </div>
          )}
          {(!conflict || blocked) && <CommandState command={command} />}
        </section>
      )}
    </Shell>
  );
}
