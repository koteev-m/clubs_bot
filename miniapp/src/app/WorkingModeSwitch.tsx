import './workingModeSwitch.css';

export default function WorkingModeSwitch({ current, change, manager = false, disabled = false }: {
  current: 'owner' | 'manager' | 'guest';
  change: () => void;
  manager?: boolean;
  disabled?: boolean;
}) {
  const work = manager ? 'manager' : 'owner';
  const labels = { owner: 'Владелец платформы', manager: 'Управление', guest: manager ? 'Как гость' : 'Гость' };
  return <nav aria-label="Режим кабинета" className="working-mode-switch" data-manager={manager || undefined}>
    {([work, 'guest'] as const).map((mode) => (
      <button key={mode} type="button" aria-pressed={current === mode}
        disabled={disabled || current === mode} onClick={change}>
        {labels[mode]}
      </button>
    ))}
  </nav>;
}
