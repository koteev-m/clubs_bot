import { useRemote } from '../client/onboarding.hooks';
import { OnboardingError } from '../client/onboarding.api';
import { parsePilotEntry } from './managedBotPilot.api';
import { ManagedGuestDetails, readPreview } from './ManagedGuestPreview';

export default function ManagedPilotGuest({ search, credential }: { search: string; credential: string }) {
  const launch = parsePilotEntry('/managed-bot-pilot/app' + search);
  const path = launch && credential ? '/api/managed-bot-pilot/guest/' + launch.entry + '/' + launch.epoch : null;
  const remote = useRemote<unknown>(credential, path, undefined, {
    onSuccess(data) {
      if (!readPreview(data)) throw new OnboardingError(502, 'invalid_response');
    },
  });
  const preview = path && !remote.stale && !remote.error && !remote.loading ? readPreview(remote.data) : undefined;
  return <main className="gc-shell gc-directory" lang="ru">
    <header className="gc-header"><p className="gc-muted">Закрытая проверка</p>
      <h1>{preview?.clubName ?? 'Гостевой кабинет'}</h1></header>
    {preview ? <ManagedGuestDetails preview={preview} refresh={remote.refresh} />
      : <section className="gc-card">
        {!path ? <p>Откройте пробный вход из Telegram-бота заведения.</p>
          : remote.error ? <>
            <p role="alert">Не удалось подтвердить пробный вход.</p>
            <button className="gc-secondary" disabled={remote.retrying} onClick={remote.refresh}>Проверить снова</button>
          </> : <p role="status">Проверяем доступ…</p>}
      </section>}
  </main>;
}
