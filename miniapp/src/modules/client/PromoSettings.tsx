import { useState } from 'react';
import {
  type Desk,
  type Editor,
  type PromoNight,
  type Run,
  instantValue,
  localValue,
  when,
  selectedIds,
} from './promo';

export function ClubDateField({
  label,
  value,
  onChange,
  zone,
  max,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  zone: string;
  max?: string;
}) {
  const at = instantValue(value, zone);
  return (
    <label>
      {label}
      <span className="pc-date">
        <span aria-hidden>{at ? when(at, zone) : 'Укажите дату и время'}</span>
        <input
          aria-label={label}
          type="datetime-local"
          value={value}
          max={max}
          required
          onChange={(e) => onChange(e.target.value)}
        />
      </span>
    </label>
  );
}

export function DateRule({ night, data, run }: { night: PromoNight; data: Desk; run: Run }) {
  const allowed = data.teams.filter((t) => t.edit);
  const [selected, setSelected] = useState(allowed[0]?.id);
  const preset = data.boss ? undefined : allowed.find((t) => t.id === selected);
  const [rule, setRule] = useState<PromoNight['rule']>(
    data.boss ? night.rule : preset?.enabled ? 'OPEN' : 'CLOSED',
  );
  const [conditions, setConditions] = useState(preset?.conditions ?? night.conditions);
  const [cutoff, setCutoff] = useState(localValue(preset?.cutoff ?? night.cutoff, night.timezone));
  const [until, setUntil] = useState(localValue(preset?.until ?? night.until, night.timezone));
  const [teams, setTeams] = useState(
    data.teams.filter((t) => t.edit).map((t) => ({ ...t, quota: t.quota ?? '' })),
  );
  const first = instantValue(cutoff, night.timezone);
  const last = instantValue(until, night.timezone);
  const badTime =
    !first ||
    !last ||
    Date.parse(first) > Date.parse(last) ||
    Date.parse(last) > Date.parse(night.end) ||
    Date.parse(last) <= Date.parse(night.start);
  const slots = teams
    .filter((t) => (data.boss || t.id === selected) && (t.enabled || t.quota || t.showcase))
    .map((t) => ({ team: t.id, showcase: t.showcase, enabled: t.enabled, quota: t.quota }));
  return (
    <form
      className="pc-card"
      onSubmit={(e) => {
        e.preventDefault();
        if (!badTime)
          run({
            action: 'date',
            revision: data.revision,
            night: night.id,
            rule,
            conditions,
            cutoff: first,
            until: last,
            slots,
          });
      }}
    >
      <h2>{data.boss ? 'Правило на эту ночь' : 'Сбор моей команды'}</h2>
      {!data.boss && (
        <>
          <small>Настройки относятся только к выбранной команде. Общие сроки клуба продлить нельзя.</small>
          <label>
            Команда
            <select
              value={selected}
              onChange={(e) => {
                const team = allowed.find((t) => t.id === e.target.value);
                if (!team) return;
                setSelected(team.id);
                setTeams(allowed.map((t) => ({ ...t, quota: t.quota ?? '' })));
                setRule(team.enabled ? 'OPEN' : 'CLOSED');
                setConditions(team.conditions ?? night.conditions);
                setCutoff(localValue(team.cutoff ?? night.cutoff, night.timezone));
                setUntil(localValue(team.until ?? night.until, night.timezone));
              }}
            >
              {allowed.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      <div className="pc-toggle">
        {(['OPEN', 'CLOSED', 'INHERIT'] as const)
          .filter((key) => data.boss || key !== 'INHERIT')
          .map((key, i) => (
            <button
              key={key}
              type="button"
              aria-pressed={rule === key}
              onClick={() => {
                setRule(key);
                if (preset)
                  setTeams(teams.map((t) => (t.id === selected ? { ...t, enabled: key === 'OPEN' } : t)));
              }}
            >
              {['Открыть', 'Закрыть', 'По расписанию'][i]}
            </button>
          ))}
      </div>
      {rule !== 'CLOSED' && (
        <>
          <small>Местное время клуба · {night.timezone}</small>
          <ClubDateField label="Запись до" zone={night.timezone} value={cutoff} onChange={setCutoff} />
          <ClubDateField label="Вход по списку до" zone={night.timezone} value={until} onChange={setUntil} />
          {badTime && <p role="alert">Проверьте порядок дат и время закрытия клуба.</p>}
          <label>
            Условия входа
            <textarea
              value={conditions}
              maxLength={1000}
              rows={2}
              onChange={(e) => setConditions(e.target.value)}
            />
          </label>
          {teams.map(
            (team, i) =>
              (data.boss || team.id === selected) && (
                <div className="pc-line" key={team.id}>
                  {data.boss && (
                    <label className="pc-check">
                      <input
                        type="checkbox"
                        checked={team.enabled}
                        onChange={() =>
                          setTeams(teams.map((t, j) => (i === j ? { ...t, enabled: !t.enabled } : t)))
                        }
                      />
                      {team.name}
                    </label>
                  )}
                  {data.boss && (
                    <label className="pc-check">
                      <input
                        type="checkbox"
                        checked={Boolean(team.showcase)}
                        onChange={() =>
                          setTeams(teams.map((t, j) => (i === j ? { ...t, showcase: !t.showcase } : t)))
                        }
                      />
                      Шоукейс команды
                    </label>
                  )}
                  {(team.enabled || team.showcase) && (
                    <label>
                      Мест в списке · занято {team.used}
                      <input
                        type="number"
                        min={Math.max(1, team.used)}
                        max={1000}
                        required
                        value={team.quota}
                        onChange={(e) =>
                          setTeams(teams.map((t, j) => (i === j ? { ...t, quota: e.target.value } : t)))
                        }
                      />
                    </label>
                  )}
                </div>
              ),
          )}
        </>
      )}
      <small>
        Только эта вечеринка. Изменение сроков или условий закроет старые ссылки. Выданные приглашения сохранятся.
      </small>
      <button className="pc-main" disabled={badTime || (!data.boss && !slots.length)}>
        Сохранить на {night.date.split('-').reverse().join('.')}
      </button>
    </form>
  );
}

export function Regular({ data, run }: { data: Desk; run: Run }) {
  const [days, setDays] = useState(data.days ?? '');
  const affected = data.nights.filter((n) => {
    const day = String(new Date(n.date + 'T12:00:00Z').getUTCDay() || 7);
    return n.rule === 'INHERIT' && days.includes(day) !== n.enabled;
  });
  return (
    <section className="pc-card">
      <h2>Постоянное расписание</h2>
      <button aria-pressed={!days} onClick={() => setDays('')}>
        Только выбранные вечеринки
      </button>
      <button aria-pressed={days.length === 7} onClick={() => setDays('1234567')}>
        Все рабочие ночи
      </button>
      <div className="pc-week">
        {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((label, i) => {
          const day = String(i + 1);
          return (
            <button
              key={day}
              onClick={() =>
                setDays(
                  selectedIds([...days], day)
                    .sort()
                    .join(''),
                )
              }
              aria-pressed={days.includes(day)}
            >
              {label}
            </button>
          );
        })}
      </div>
      <small>
        Только подготовленные ночи, включая будущие. Особые даты останутся без изменений. Гости не переносятся.
      </small>
      {affected.map((n) => (
        <p key={n.id}>
          {when(n.start, n.timezone)} · {n.enabled ? 'Запись закроется' : 'Сбор разрешён'}
        </p>
      ))}
      <button
        className="pc-main"
        disabled={days === data.days}
        onClick={() => run({ action: 'regular', revision: data.revision, days })}
      >
        Сохранить правило
      </button>
    </section>
  );
}

export function EditorRule({ item, data, run }: { item: Editor; data: Desk; run: Run }) {
  const [teams, setTeams] = useState(item.teams);
  const [enabled, setEnabled] = useState(item.enabled);
  return (
    <section className="pc-card">
      <label className="pc-check">
        <input type="checkbox" checked={enabled} onChange={() => setEnabled(!enabled)} />
        Вести гостевые списки
      </label>
      <small>Только в «{data.club}». Открытие записи, сроки и лимиты на конкретную дату.</small>
      {enabled &&
        data.teams.map((t) => (
          <label className="pc-check" key={t.id}>
            <input
              type="checkbox"
              checked={teams.includes(t.id)}
              onChange={() => setTeams(selectedIds(teams, t.id))}
            />
            {t.name}
          </label>
        ))}
      <details>
        <summary>Подробнее о доступе</summary>
        <p>Постоянное расписание, состав команды, брони, посадка и деньги не входят в набор.</p>
      </details>
      <button
        disabled={enabled === item.enabled && teams.join() === item.teams.join()}
        onClick={() =>
          run({
            action: 'editor',
            assignment: item.id,
            version: item.version,
            enable: enabled,
            revision: data.revision,
            teams,
          })
        }
      >
        {enabled ? 'Сохранить доступ' : 'Отозвать доступ'}
      </button>
    </section>
  );
}
