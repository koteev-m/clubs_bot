import { useEffect, useState, type ReactNode } from 'react';
import { ClipboardList, Search, Users, Wallet, X } from 'lucide-react';
import MoneyInput from '../../shared/MoneyInput';
import {
  articleValid,
  countValid,
  displayInput,
  peopleLabels,
  personFields,
  type Article,
  type Shift,
  type ShiftFields,
} from './financeShift';

type Change = (section: keyof ShiftFields, id: string, value: string) => void;
type Tools = { query: string; missing: boolean; open: boolean };
export const initialTools: Tools = { query: '', missing: false, open: false };

function Amount({
  row,
  value,
  change,
  archived,
}: {
  row: Article;
  value: string;
  change: Change;
  archived: boolean;
}) {
  const count = row.reportSource === 'COUNT';
  const name = row.name ?? 'Статья без названия';
  const format = !count && !!value && articleValid(row, value);
  const props = {
    'aria-label': name,
    'aria-invalid': !!value && !articleValid(row, value),
    value,
    disabled: row.editable === false,
    placeholder: '—',
    enterKeyHint: 'next' as const,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      change('articles', row.id, event.target.value),
  };
  return (
    <label
      className={
        displayInput(value).length > 8 || value.length > 9
          ? 'fin-wide'
          : undefined
      }
    >
      <span>
        {name}
        {archived && (
          <small>
            {row.includeInTotal ? 'Входит в выручку' : 'Вне выручки'}
          </small>
        )}
      </span>
      <span className="fin-cell">
        {count ? (
          <input {...props} inputMode="numeric" maxLength={10} />
        ) : (
          <MoneyInput
            {...props}
            className={format ? 'fin-formatted' : undefined}
          />
        )}
        {format && <b aria-hidden>{displayInput(value)}</b>}
        <span aria-hidden>{count ? 'шт.' : '₽'}</span>
      </span>
    </label>
  );
}

function Block({
  title,
  icon,
  children,
}: {
  title: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="fin-group">
      <h3>
        {icon ?? <ClipboardList aria-hidden size={15} />}
        {title}
      </h3>
      <div className="finance-shift-articles">{children}</div>
    </section>
  );
}

export function missingFields(shift: Shift, fields: ShiftFields) {
  return (
    personFields.filter((key) => !countValid(fields.people[key])).length +
    shift.bracelets.filter(
      (row) => row.editable !== false && !countValid(fields.bracelets[row.id]),
    ).length +
    shift.articles.filter(
      (row) =>
        row.editable !== false &&
        row.reportSource !== 'TABLE_RECEIPTS' &&
        !articleValid(row, fields.articles[row.id] ?? ''),
    ).length
  );
}

export default function FinanceForm({
  shift,
  fields,
  change,
  disabled,
  tools,
  setTools,
  jump,
}: {
  shift: Shift;
  fields: ShiftFields;
  change: Change;
  disabled: boolean;
  tools: Tools;
  setTools: (value: Tools) => void;
  jump: (id: string) => void;
}) {
  const closed = shift.status === 'CLOSED';
  const automatic = shift.reportingModel === 'AUTOMATIC';
  const active = (row: { editable?: boolean }) =>
    closed || row.editable !== false;
  const matches = (name: string | null) =>
    !tools.query.trim() ||
    name
      ?.toLocaleLowerCase('ru')
      .includes(tools.query.trim().toLocaleLowerCase('ru'));
  const missing = missingFields(shift, fields);
  // Keep the row for the whole filter session, including after the first valid digit.
  const [kept, keep] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!tools.missing) keep(new Set());
  }, [tools.missing]);
  const changeField: Change = (section, id, value) => {
    if (tools.missing) keep((old) => new Set(old).add(section + id));
    change(section, id, value);
  };
  const countMatches = (name: string | null, value: string, code: string) =>
    matches(name) && (!tools.missing || kept.has(code) || !countValid(value));
  const people = personFields.filter((key) =>
    countMatches(peopleLabels[key], fields.people[key], 'people' + key),
  );
  const bracelets = shift.bracelets.filter((b) =>
    countMatches(b.name, fields.bracelets[b.id], 'bracelets' + b.id),
  );
  const articles = shift.articles.filter(
    (row) =>
      matches(row.name) &&
      row.reportSource !== 'TABLE_RECEIPTS' &&
      (!tools.missing ||
        kept.has('articles' + row.id) ||
        !articleValid(row, fields.articles[row.id] ?? '')),
  );
  const current = articles.filter(active);
  const counted = current.filter((row) => row.reportSource === 'COUNT');
  const included = current.filter(
    (row) => row.includeInTotal && row.reportSource !== 'COUNT',
  );
  const excluded = current.filter(
    (row) => !row.includeInTotal && row.reportSource !== 'COUNT',
  );
  const archive = articles.filter((a) => !active(a) && !tools.missing);
  const older = bracelets.filter((a) => !active(a) && !tools.missing);
  const amounts = (rows: Article[], archived = false) =>
    rows.map((row) => (
      <Amount
        key={row.id}
        row={row}
        change={changeField}
        archived={archived}
        value={fields.articles[row.id] ?? ''}
      />
    ));
  const counts = (rows: Shift['bracelets']) => (
    <div className="finance-shift-counts">
      {rows.map((row) => (
        <label key={row.id}>
          <span>{row.name ?? 'Тип браслета неизвестен'}</span>
          <input
            inputMode="numeric"
            enterKeyHint="next"
            placeholder="—"
            value={fields.bracelets[row.id] ?? ''}
            maxLength={10}
            disabled={row.editable === false}
            onChange={(e) => changeField('bracelets', row.id, e.target.value)}
          />
        </label>
      ))}
    </div>
  );
  return (
    <>
      <div className="fin-tools" id="fin-fields">
        <h2>{closed ? 'Показатели' : 'Ручной ввод'}</h2>
        <button
          type="button"
          onClick={() => {
            setTools(initialTools);
            jump('fin-people');
          }}
        >
          <Users size={17} aria-hidden />
          Посетители
        </button>
        <button
          type="button"
          aria-expanded={tools.open}
          onClick={() => {
            if (tools.open) setTools(initialTools);
            else {
              setTools({ ...tools, open: true });
              jump('fin-query');
            }
          }}
        >
          {tools.open ? (
            <>
              <X size={17} />
              Скрыть
            </>
          ) : (
            <>
              <Search size={17} />
              Найти
            </>
          )}
        </button>
      </div>
      {tools.open && (
        <div className="fin-search">
          <input
            id="fin-query"
            type="search"
            placeholder="Статья или показатель"
            aria-label="Поиск показателей"
            value={tools.query}
            onChange={(e) => setTools({ ...tools, query: e.target.value })}
          />
          {!closed && (
            <button
              type="button"
              aria-pressed={tools.missing}
              onClick={() => setTools({ ...tools, missing: !tools.missing })}
            >
              Пропуски · {missing}
            </button>
          )}
        </div>
      )}
      {!current.length &&
        !people.length &&
        !bracelets.some(active) &&
        !archive.length &&
        !older.length && (
          <p className="po-notice">
            {tools.missing && !missing
              ? 'Все поля заполнены.'
              : 'Нет совпадений. Измените поиск.'}
          </p>
        )}
      <fieldset
        className="fin-fields"
        aria-label="Статьи выручки"
        disabled={disabled}
      >
        {included.length > 0 && (
          <Block
            title={
              automatic
                ? 'За смену · без сумм по столам'
                : 'В выручку · с начала смены'
            }
            icon={<Wallet size={15} aria-hidden />}
          >
            {amounts(included)}
          </Block>
        )}
        {excluded.length > 0 && (
          <Block title="Справочно · вне выручки">{amounts(excluded)}</Block>
        )}
        {counted.length > 0 && (
          <Block title="Количество · вне выручки">{amounts(counted)}</Block>
        )}
        {!shift.articles.length && (
          <p className="po-muted">В справочнике нет доступных статей.</p>
        )}
      </fieldset>
      <div id="fin-people" className="fin-fields">
        {people.length > 0 && (
          <fieldset className="po-card finance-shift-card" disabled={disabled}>
            <legend>Посетители</legend>
            <div className="finance-shift-counts">
              {people.map((key) => (
                <label key={key}>
                  <span>{peopleLabels[key]}</span>
                  <input
                    aria-label={
                      key === 'rejected' ? 'Отказы во входе' : undefined
                    }
                    inputMode="numeric"
                    enterKeyHint="next"
                    placeholder="—"
                    maxLength={10}
                    value={fields.people[key]}
                    onChange={(e) => changeField('people', key, e.target.value)}
                  />
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {bracelets.some(active) && (
          <fieldset className="po-card finance-shift-card" disabled={disabled}>
            <legend>Браслеты</legend>
            {counts(bracelets.filter(active))}
          </fieldset>
        )}
        {older.length > 0 && (
          <section
            className="finance-shift-archive"
            aria-label="Архивные браслеты"
          >
            <h3>Архивные браслеты</h3>
            {counts(older)}
          </section>
        )}
        {archive.length > 0 && (
          <section
            className="finance-shift-archive"
            aria-label="Архивные статьи"
          >
            <h3>Архивные статьи</h3>
            <div className="finance-shift-articles">
              {amounts(archive, true)}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
