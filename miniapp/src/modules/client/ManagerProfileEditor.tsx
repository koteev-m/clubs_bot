import { useEffect, useState, useRef } from 'react';
import { Armchair, CalendarCheck, Check, ChevronDown, Megaphone, SlidersHorizontal, ScanLine, Wallet, Briefcase } from 'lucide-react';
import { actionCondition, coveredBy, managerActions, presets, sections, selectAction } from './managerCapabilities';
import './manager-access.css';

import type { AccessOption } from './ManagerAccess';
type Selection = { title: string; actions: string[] };
const icons = [Megaphone, Armchair, CalendarCheck, Briefcase, ScanLine, Wallet];

export function EffectiveActions({ actions }: { actions: string[] }) {
  const selected = sections.flatMap(([, codes]) => codes).filter(code => actions.includes(code) || coveredBy(code, actions));
  const granted = selected.filter(code => !actionCondition(code, actions));
  const pending = selected.filter(code => actionCondition(code, actions));
  return <section className="ma-change" aria-label="Итоговые полномочия">
    <strong>Итоговые полномочия</strong>
    <p className="ma-note">Карточка клуба{granted.length ? ' и выбранные действия' : ' без дополнительных действий'}.</p>
    {granted.length > 0 && <ul>{granted.map(code => <li key={code}>{managerActions[code]}</li>)}</ul>}
    {pending.length > 0 && <>
      <strong>Пока недоступно</strong>
      <ul>{pending.map(code => <li key={code}>{managerActions[code]}. {actionCondition(code, actions)}.</li>)}</ul>
    </>}
    <p className="ma-note">Доступ к конкретным каналам и финансовым отчётам оформляется отдельно.</p>
  </section>;
}

export function IncludedActions({ actions }: { actions: string[] }) {
  const included = Object.keys(managerActions).filter(code => !actions.includes(code) && coveredBy(code, actions));
  if (!included.length) return null;
  return <div className="ma-change" aria-label="Права в составе настроек">
    <strong>Доступно через настройки клуба</strong>
    <ul>{included.map(code => <li key={code}>{managerActions[code]} · {coveredBy(code, actions)}</li>)}</ul>
  </div>;
}

export function ManagerFields({ available, value, onChange, disabled }: {
  available: string[]; value: Selection; onChange: (next: Selection) => void; disabled: boolean;
}) {
  const selected = new Set(value.actions);
  const controls = useRef<HTMLHeadingElement>(null);
  const [hint, setHint] = useState('');
  return <fieldset className="ma-fields" disabled={disabled}>
    <label className="ob-field"><span>Должность · необязательно</span>
      <input placeholder="Например, арт-директор" value={value.title} maxLength={80}
        onChange={event => onChange({ ...value, title: event.target.value })} />
    </label>
    <h3>Набор полномочий</h3>
    <p className="ma-note">Можно добавить несколько наборов. Убрать отдельные действия можно ниже. Должность не меняет доступ.</p>
    <div className="ma-presets">
      {[0, 2, 1, 4, 5, 3].map(index => {
        const { title, codes, help } = presets[index];
        const Icon = icons[index];
        const active = codes.every(code => selected.has(code));
        return <button key={title} type="button" aria-pressed={active}
          disabled={codes.some(code => !available.includes(code))}
          onClick={() => {
            if (active && codes.length === 1) {
              setHint('');
              onChange({ ...value, actions: selectAction(value.actions, codes[0], false) });
            } else {
              setHint(help);
              onChange({ ...value, actions: Array.from(new Set([...value.actions, ...codes])) });
            }
          }}>
          <Icon aria-hidden size={19} />{active && <Check className="ma-check" size={17} aria-hidden />}
          <span>{title}</span></button>;
      })}
      <button type="button" className="ma-custom" onClick={() => {
        controls.current?.focus();
        controls.current?.scrollIntoView({ block: 'start' });
      }}><SlidersHorizontal size={19} aria-hidden />Индивидуальный набор</button>
    </div>
    <p className="ma-help" aria-live="polite">{hint || (selected.size
      ? 'Галочкой отмечены полностью выбранные наборы.'
      : 'Пока доступна только карточка клуба. Выберите нужные действия.')}</p>
    <IncludedActions actions={value.actions} />
    <div className="ma-heading"><h3 tabIndex={-1} ref={controls}>Разрешённые действия</h3><span>{selected.size}</span></div>
    {sections.map(([name, codes]) => {
      const visible = codes.filter(code => available.includes(code));
      if (!visible.length) return null;
      const count = visible.filter(c => selected.has(c)).length;
      return <details key={name}>
        <summary><span>{name}</span><small>{count} из {visible.length}</small><ChevronDown aria-hidden size={17}/></summary>
        {visible.map(code => <label className="ma-option" key={code}>
          <input type="checkbox" checked={selected.has(code)}
            onChange={event => {
              setHint('');
              onChange({ ...value, actions: selectAction(value.actions, code, event.target.checked) });
            }}/>
          <span>{managerActions[code]}
            {coveredBy(code, value.actions) && <small className="ma-via">Доступно и через {coveredBy(code, value.actions)}</small>}
          </span>
        </label>)}
        {name === 'Новости и каналы' && <p className="ma-note">Публикации в Telegram выдаются отдельно в разделе «Публикации в каналах» для каждого канала с разрешения владельца. Набор эти права не меняет.</p>}
        {name === 'Депозиты и показатели' && <p className="ma-note">Для записи депозита нужны посадка и просмотр поступлений. Финансовые отчёты и закрытие смены сюда не входят.</p>}
        {name === 'Работа с гостями' && <p className="ma-note">Для ответа или смены статуса отдельно разрешите читать обращения.</p>}
        {name === 'Работа в команде' && <p className="ma-note">Сотрудник сам выбирает доступные уведомления. Подписки автоматически не включаются.</p>}
      </details>;
    })}
  </fieldset>;
}

export function ManagerProfileEditor({ options, disabled, apply, positionTitle, onDirty, verify, remaining }: {
  verify?:()=>void;
  remaining?:React.ReactNode;
  onDirty: (dirty: boolean) => void;
  options: AccessOption[]; disabled: boolean; positionTitle?: string;
  apply: (changes: AccessOption[], title?: string) => void;
}) {
  const [value, setValue] = useState<Selection>(() => ({
    title: positionTitle ?? '', actions: options.filter(o => o.enabled).map(o => o.permission),
  }));
  const ref = useRef<HTMLDivElement>(null);
  const [reviewing, review] = useState(false);
  const available = options.map(o => o.permission);
  const changes = options.filter(option => value.actions.includes(option.permission) !== option.enabled)
    .map(option => ({ ...option, enabled: !option.enabled }));
  const renamed = value.title.trim() !== (positionTitle ?? '');
  const dirty = changes.length > 0 || renamed;
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  const step = (next: boolean) => {
    review(next);
    requestAnimationFrame(() => ref.current?.scrollIntoView?.({ block: 'start' }));
  };
  return <div ref={ref} className="ma-edit">
    {reviewing ? <section aria-label="Состав доступов">
      <h3>Проверьте изменения</h3>
      {renamed && <p>Должность · {value.title.trim() || 'Без названия'}</p>}
      {[true, false].map(enabled => {
        const group = changes.filter(c => c.enabled === enabled && (enabled || !coveredBy(c.permission, value.actions)));
        return group.length > 0 && <div key={String(enabled)} className="ma-change">
          <strong>{enabled ? 'Разрешить' : 'Отозвать'}</strong>
          <ul>{group.map(c => <li key={c.permission}>{managerActions[c.permission]}</li>)}</ul>
        </div>;
      })}
      {changes.some(c => !c.enabled && coveredBy(c.permission, value.actions)) &&
        <p>Отдельное разрешение будет снято. Для полного отзыва отключите и соответствующую настройку клуба.</p>}
      <IncludedActions actions={value.actions} />
      <EffectiveActions actions={value.actions} />
      {remaining}
      <button type="button" disabled={disabled} className="ob-button ob-primary" onClick={() => apply(changes, renamed ? value.title.trim() : undefined)}>Подтвердить доступы</button>
      <button type="button" disabled={disabled} className="ob-button" onClick={() => step(false)}>Вернуться к выбору</button>
    </section> : <>
      <ManagerFields available={available} value={value} onChange={setValue} disabled={disabled}/>
      <button type="button" className="ob-button ob-primary" disabled={disabled || !dirty}
        onClick={() => {verify?.();step(true)}}>Проверить изменения</button>
    </>}
  </div>;
}
