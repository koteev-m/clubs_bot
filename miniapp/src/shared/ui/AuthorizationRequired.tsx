export default function AuthorizationRequired() {
  return (
    <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
      <div className="max-w-sm w-full rounded-lg border border-divider bg-surface p-5 text-center space-y-2">
        <div className="text-lg font-semibold">Нужна авторизация</div>
        <div className="text-sm text-muted">
          Перезапустите мини‑приложение в Telegram и подтвердите доступ.
        </div>
      </div>
    </div>
  );
}
