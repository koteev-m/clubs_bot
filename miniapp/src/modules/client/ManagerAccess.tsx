import { useState } from 'react';

export type AccessOption = { permission: string; enabled: boolean };

export function ManagerAccess({ options, label, disabled, apply }: {
  options: AccessOption[]; label: (permission: string) => string; disabled: boolean;
  apply: (changes: AccessOption[]) => void;
}) {
  const [selected, select] = useState(() => new Set(options.filter(option => option.enabled).map(option => option.permission)));
  const [reviewing, review] = useState(false);
  const changes = options.filter(option => selected.has(option.permission) !== option.enabled)
    .map(option => ({ ...option, enabled: selected.has(option.permission) }));

  return <fieldset disabled={disabled} className="cm-access">
    <legend>Доступы</legend>
    {reviewing ? <section aria-label="Состав доступов">
      <h3>Доступы после подтверждения</h3>
      <ul>{options.filter(option => selected.has(option.permission)).map(option =>
        <li key={option.permission}>{label(option.permission)}</li>)}</ul>
      {selected.size === 0 && <p>Активных доступов из этого перечня не останется.</p>}
      {changes.some(option => !option.enabled) && <>
        <h3>Отозвать</h3>
        <ul>{changes.filter(option => !option.enabled).map(option =>
          <li key={option.permission}>{label(option.permission)}</li>)}</ul>
      </>}
      <button type="button" className="ob-button ob-primary" onClick={() => apply(changes)}>Подтвердить доступы</button>
      <button type="button" className="ob-button" onClick={() => review(false)}>Вернуться к выбору</button>
    </section> : <>
      <button type="button" className="ob-button" onClick={() => select(new Set(options.map(option => option.permission)))}>
        Выбрать все доступные
      </button>
      {options.map(option => <label key={option.permission}>
        <input type="checkbox" checked={selected.has(option.permission)} onChange={event => {
          const next = new Set(selected);
          if (event.target.checked) next.add(option.permission);
          else next.delete(option.permission);
          select(next);
        }} />
        <span>{label(option.permission)}</span> <small>{option.enabled ? 'Выдано' : 'Не выдано'}</small>
      </label>)}
      <button type="button" className="ob-button" disabled={!changes.length} onClick={() => review(true)}>Проверить изменения</button>
    </>}
  </fieldset>;
}
