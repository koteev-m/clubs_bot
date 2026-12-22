import { useState, type ReactNode } from 'react';
import { Field } from './OnboardingShared';
import {
  defaults,
  keys,
  sections,
  weekdays,
  type Configuration,
  type Revision,
  type Section,
} from './templateConfig';
import { icons } from './TemplateSummary';

// Native time fields can render AM/PM even in a Russian Telegram WebView.
const clockPattern = '([01][0-9]|2[0-3]):[0-5][0-9]';
const clockTime = new RegExp('^' + clockPattern + '$');

function Minutes({
  title,
  value,
  change,
  optional = false,
}: {
  title: string;
  value: number | null;
  change: (value: number) => void;
  optional?: boolean;
}) {
  return (
    <Field label={title}>
      <input
        type="number"
        inputMode="numeric"
        required={!optional}
        min={optional ? 1 : 0}
        max={1440}
        placeholder={optional ? 'Срок не задан' : '0–1440'}
        value={value == null || Number.isNaN(value) ? '' : value}
        onChange={(event) => change(event.target.valueAsNumber)}
      />
    </Field>
  );
}

function names(input: string[]) {
  return input.map((item) => item.trim()).filter(Boolean);
}

export default function TemplateEditor({
  source,
  disabled,
  submit,
}: {
  source?: Revision;
  disabled: boolean;
  submit: (name: string, settings: Configuration) => void;
}) {
  const [name, setName] = useState(source?.name ?? '');
  const [enabled, setEnabled] = useState(
    () => new Set(keys.filter((key) => source?.settings[key])),
  );
  const [settings, set] = useState({ ...defaults, ...source?.settings });
  const [error, setError] = useState('');
  const { weekly, tables, booking, finance, modules } = settings;
  function section(key: Section, children: ReactNode) {
    const Icon = icons[key];
    return (
      <section className="po-card ct-part">
        <label className="ct-switch">
          <Icon size={19} aria-hidden />
          <strong>{sections[key]}</strong>
          <input
            type="checkbox"
            checked={enabled.has(key)}
            onChange={(event) => {
              const next = new Set(enabled);
              if (event.target.checked) next.add(key);
              else next.delete(key);
              setEnabled(next);
            }}
          />
        </label>
        {enabled.has(key) && <div className="ct-fields">{children}</div>}
      </section>
    );
  }
  return (
    <form
      className="ct"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim() || !enabled.size)
          return setError('Укажите название и выберите хотя бы один раздел.');
        const config = Object.fromEntries(
          [...enabled].map((key) => [key, settings[key]]),
        ) as Configuration;
        if (
          config.weekly &&
          (!clockTime.test(weekly.open) || !clockTime.test(weekly.close))
        ) {
          return setError('Введите время в формате ЧЧ:ММ от 00:00 до 23:59.');
        }
        if (
          config.weekly &&
          (!weekly.days.length || weekly.open === weekly.close)
        )
          return setError(
            'Выберите рабочие дни и укажите разное время открытия и закрытия.',
          );
        if (config.tables)
          config.tables = {
            ...tables,
            minDeposit: tables.minDeposit.replace(',', '.'),
          };
        if (config.finance) {
          const group = finance.group.trim();
          const articles = names(finance.articles);
          const bracelets = names(finance.bracelets);
          if (!group || !articles.length)
            return setError('Укажите группу и хотя бы одну статью.');
          if (
            [articles, bracelets].some(
              (list) =>
                list.length > 20 ||
                list.some((item) => item.length > 80) ||
                new Set(list.map((item) => item.toLowerCase())).size !==
                  list.length,
            )
          )
            return setError(
              'До 20 разных названий в каждом списке, не длиннее 80 символов.',
            );
          config.finance = { group, articles, bracelets };
        }
        setError('');
        submit(name.trim(), config);
      }}
    >
      <fieldset disabled={disabled}>
        <Field label="Название шаблона">
          <input
            required
            maxLength={80}
            placeholder="Например, камерный бар"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <p className="ct-hint">
          Выберите нужные разделы. Остальные можно настроить в новом заведении.
        </p>
        {section(
          'weekly',
          <>
            <div className="ct-days" aria-label="Дни открытия" role="group">
              {weekdays.map((day, index) => {
                const num = index + 1;
                const checked = weekly.days.includes(num);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={checked}
                    onClick={() =>
                      set({
                        ...settings,
                        weekly: {
                          ...weekly,
                          days: checked
                            ? weekly.days.filter((d) => d !== num)
                            : [...weekly.days, num].sort(),
                        },
                      })
                    }
                  >
                    {day}
                  </button>
                );
              })}
            </div>
            <div className="ct-pair">
              {(['open', 'close'] as const).map((key) => (
                <Field
                  key={key}
                  label={key === 'open' ? 'Открытие' : 'Закрытие'}
                >
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="ЧЧ:ММ"
                    required
                    pattern={clockPattern}
                    value={weekly[key]}
                    onInvalid={(e) =>
                      e.currentTarget.setCustomValidity(
                        'Введите время от 00:00 до 23:59, например 22:30.',
                      )
                    }
                    onChange={(e) => {
                      e.currentTarget.setCustomValidity('');
                      const time = e.target.value.replace(
                        /^([0-9]{2})([0-9]{1,2})$/,
                        '$1:$2',
                      );
                      set({ ...settings, weekly: { ...weekly, [key]: time } });
                    }}
                  />
                </Field>
              ))}
            </div>
            <p>
              По времени заведения, ЧЧ:ММ.
              {clockTime.test(weekly.open) &&
                clockTime.test(weekly.close) &&
                weekly.close < weekly.open &&
                ' Закрытие на следующий день.'}
            </p>
          </>,
        )}
        {section(
          'booking',
          <>
            <Minutes
              title="Приём онлайн-броней, мин до закрытия"
              value={booking.cutoffMinutes}
              change={(cutoffMinutes) =>
                set({ ...settings, booking: { ...booking, cutoffMinutes } })
              }
            />
            <Minutes
              title="На оформление брони, мин"
              optional
              value={booking.holdMinutes}
              change={(v) =>
                set({
                  ...settings,
                  booking: {
                    ...booking,
                    holdMinutes: Number.isNaN(v) ? null : v,
                  },
                })
              }
            />
            <Minutes
              title="Ждать опаздывающего гостя, мин"
              value={booking.retentionMinutes}
              change={(retentionMinutes) =>
                set({ ...settings, booking: { ...booking, retentionMinutes } })
              }
            />
          </>,
        )}
        {section(
          'tables',
          <>
            <div className="ct-pair">
              <Field label="Столов">
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={100}
                  required
                  value={tables.count || ''}
                  onChange={(e) =>
                    set({
                      ...settings,
                      tables: { ...tables, count: +e.target.value },
                    })
                  }
                />
              </Field>
              <Field label="Мест за столом">
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={50}
                  required
                  value={tables.capacity || ''}
                  onChange={(e) =>
                    set({
                      ...settings,
                      tables: { ...tables, capacity: +e.target.value },
                    })
                  }
                />
              </Field>
            </div>
            <Field label="Минимальный депозит за стол, ₽">
              <input
                required
                pattern="[0-9]{1,10}([.,][0-9]{1,2})?"
                inputMode="decimal"
                value={tables.minDeposit}
                onChange={(e) =>
                  set({
                    ...settings,
                    tables: { ...tables, minDeposit: e.target.value },
                  })
                }
              />
            </Field>
            <p>
              Один основной зал. Столы будут пронумерованы с 1. Схему можно
              настроить позже.
            </p>
          </>,
        )}
        {section(
          'finance',
          <>
            <Field label="Группа выручки">
              <input
                required
                maxLength={80}
                value={finance.group}
                onChange={(e) =>
                  set({
                    ...settings,
                    finance: { ...finance, group: e.target.value },
                  })
                }
              />
            </Field>
            <Field label="Статьи, по одной на строку">
              <textarea
                rows={3}
                required
                placeholder={'Бар\nКухня'}
                value={finance.articles.join('\n')}
                onChange={(e) =>
                  set({
                    ...settings,
                    finance: {
                      ...finance,
                      articles: e.target.value.split('\n'),
                    },
                  })
                }
              />
            </Field>
            <p>Суммы вводятся вручную и входят в итог.</p>
            <Field label="Типы браслетов, если нужны">
              <textarea
                rows={2}
                placeholder="По одному на строку"
                value={finance.bracelets.join('\n')}
                onChange={(e) =>
                  set({
                    ...settings,
                    finance: {
                      ...finance,
                      bracelets: e.target.value.split('\n'),
                    },
                  })
                }
              />
            </Field>
          </>,
        )}
        {section(
          'modules',
          <>
            <Minutes
              title="Время с начала ночи, мин"
              value={modules.earlyWindowMinutes}
              change={(earlyWindowMinutes) =>
                set({ ...settings, modules: { earlyWindowMinutes } })
              }
            />
            <p>
              Сохранится только интервал. Модуль не включится автоматически.
            </p>
          </>,
        )}
        {error && (
          <p role="alert" className="po-notice">
            {error}
          </p>
        )}
        <button type="submit" className="po-primary">
          Сохранить черновик
        </button>
      </fieldset>
    </form>
  );
}
