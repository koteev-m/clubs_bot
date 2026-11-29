import './workingModeSwitch.css';

export default function WorkingModeSwitch({ current, change }: {
  current: 'owner' | 'guest';
  change: () => void;
}) {
  return <nav aria-label="Режим кабинета" className="working-mode-switch">
    {(['owner', 'guest'] as const).map((mode) => (
      <button key={mode} type="button" aria-pressed={current === mode}
        disabled={current === mode} onClick={change}>
        {mode === 'owner' ? 'Владелец платформы' : 'Гость'}
      </button>
    ))}
  </nav>;
}
