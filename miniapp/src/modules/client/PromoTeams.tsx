import { useState } from 'react';
import { matchesWorkSearch, WorkSearch } from './WorkPage';
import { type Desk, type Team, type Run, type Report, selectedIds } from './promo';

const labels: Record<string, string> = {
  BOOKED: 'Забронировано',
  CONFIRMED: 'Подтверждено',
  CANCELLED: 'Отменено',
  SEATED: 'С посадкой',
  NO_SHOW: 'Неявка',
};
export function Totals({ value }: { value?: Report }) {
  if (!value) return null;
  return (
    <>
      <div className="pc-counts">
        {[
          [value.manual, 'Вручную'],
          [value.electronic, 'По ссылке'],
          [value.named, 'Именные'],
          [value.arrivals, 'Пришли'],
        ].map(([n, label]) => (
          <div key={label}>
            <strong>{n}</strong>
            <small>{label}</small>
          </div>
        ))}
      </div>
      {value.bookings && (
        <small>
          Брони по текущему статусу ·{' '}
          {Object.entries(value.bookings)
            .map(([k, v]) => (labels[k] ?? k) + ' ' + v)
            .join(' · ') || 'пока нет'}
        </small>
      )}
    </>
  );
}

export function Occupancy({ team }: { team: Team }) {
  if (!team.quota || !(Number(team.quota) > 0)) return null;
  return (
    <div className="pc-space">
      <span>
        Занято {team.used} из {team.quota}
      </span>
      <strong>Осталось {Math.max(0, Number(team.quota) - team.used)}</strong>
      <progress aria-label="Общая квота команды" value={team.used} max={Number(team.quota)} />
    </div>
  );
}

export function MemberOverview({ data }: { data: Desk }) {
  const teams=data.teams.filter(t=>t.member);
  if (!teams.length || !data.focus) return null;
  return <section className="pc-card pc-memberships">
    <h2>Мои команды</h2>
    <small>Квота общая для команды. Право брони выдаётся отдельно.</small>
    {teams.map(t=><div key={t.id} className="pc-membership">
      <div><b>{t.name}</b><small>{t.lead?'Руководитель':'Участник'}</small></div>
      <div>
        <b>{!t.enabled || !t.open ? 'Запись закрыта' : t.quota ?
          'Осталось ' + Math.max(0,Number(t.quota) - t.used) + ' из ' + t.quota : 'Нет данных о квоте'}</b>
        {t.mine && <small>Приходы от меня · {t.mine.arrivals}</small>}
      </div>
    </div>)}
  </section>;
}

export function Teams({ data, run }: { data: Desk; run: Run }) {
  const [label, setLabel] = useState('');
  const [recipient, setRecipient] = useState('');
  return (
    <>
      {data.teams.map((team) => (
        <TeamCard key={team.id} team={team} data={data} run={run} />
      ))}
      {data.boss && (
        <details className="pc-card" open={!data.teams.length}>
          <summary>Подключить команду</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run({ action: 'connect', label, recipient, revision: data.revision });
            }}
          >
            <label>
              Название команды
              <input required maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <label>
              Telegram ID руководителя
              <input
                inputMode="numeric"
                required
                pattern="[1-9][0-9]*"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
              />
            </label>
            <small>Приглашение действует сутки. Руководитель сам добавит участников. Брони выключены.</small>
            <button className="pc-main">Создать приглашение</button>
          </form>
        </details>
      )}
      <details className="pc-card">
        <summary>Как считаем</summary>
        <p>
          Ручная строка и подтверждение по ссылке занимают по одному месту. Для именного приглашения место
          резервируется при выдаче. Повторное подтверждение его не расходует.
        </p>
        <p>
          Приход учитывается по отметке входа. Бронь с посадкой считается одной бронью, независимо от числа
          гостей. Вклад участников и общая ссылка уже входят в результаты команды.
          Первое подтверждение аккаунта определяет авторство на эту ночь.
        </p>
      </details>
    </>
  );
}

function TeamCard({ team, data, run }: { team: Team; data: Desk; run: Run }) {
  const [recipient, setRecipient] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [grant, setGrant] = useState(true);
  const base = { team: team.id, revision: data.revision };
  const leader = team.people?.find((p) => p.lead && !p.ended);
  function batch() {
    if (
      !chosen.length ||
      !window.confirm(
        (grant ? 'Разрешить свои брони' : 'Отозвать право брони') +
          ' в «' +
          data.club +
          '» для выбранных участников?\n' +
          team.people
            ?.filter((p) => chosen.includes(p.id))
            .map((p) => p.name)
            .join(', '),
      )
    )
      return;
    run({ ...base, action: 'batch', people: chosen, grant, confirmed: true, roster: data.roster }, () =>
      setChosen([]),
    );
  }
  return (
    <section className="pc-card">
      <h2>{team.name}</h2>
      {leader && <p>Руководитель · {leader.name}</p>}
      {team.member && <small>{team.lead ? 'Вы руководитель' : 'Вы участник'} · квота общая</small>}
      {data.focus && <Occupancy team={team} />}
      {team.report && <><h3>Вся команда</h3><Totals value={team.report} /></>}
      {team.mine && <div className="pc-my-part">
        <h3>Мой вклад</h3>
        <Totals value={team.mine} />
        <small>По моим записям в этой команде, без общей ссылки.</small>
      </div>}
      {team.common && (
        <details>
          <summary>Общая ссылка</summary>
          <Totals value={team.common} />
        </details>
      )}
      {data.boss && (
        <details>
          <summary>Бронирование столов</summary>
          <label>
            Собственные брони
            <select
              value={team.sales}
              onChange={(e) => {
                if (window.confirm('Изменить доступные даты? Это не выдаёт персональных прав.'))
                  run({ ...base, action: 'sales', sales: e.target.value });
              }}
            >
              <option value="OFF">Выключено</option>
              <option value="SHOW">Только шоукейсы команды</option>
              <option value="ALL">Все ночи с открытыми продажами</option>
            </select>
          </label>
          <small>
            Только для действующих промоутеров клуба с личным разрешением. Независимые выдачи остаются прежними.
          </small>
          <div className="pc-toggle">
            {[true, false].map((enabled) => (
              <button
                key={String(enabled)}
                aria-pressed={grant === enabled}
                onClick={() => {
                  setGrant(enabled);
                  setChosen([]);
                }}
              >
                {enabled ? 'Выдать' : 'Отозвать'}
              </button>
            ))}
          </div>
          {team.people
            ?.filter((p) => p.booking && (!p.ended || p.booking === 'on'))
            .map((p) => (
              <label key={p.id} className="pc-check">
                <input
                  type="checkbox"
                  disabled={grant ? p.ended || p.booking !== 'off' : p.booking !== 'on'}
                  checked={chosen.includes(p.id)}
                  onChange={() => setChosen(selectedIds(chosen, p.id))}
                />
                <span>
                  {p.name}
                  {p.personalBooking ? ' · личный доступ сохраняется' : ''}
                  <small>
                    {
                      {
                        unassigned: 'Нет назначения промоутера',
                        independent: 'Отдельное право',
                        on: 'Выдано',
                        off: 'Не выдано',
                      }[p.booking!]
                    }
                  </small>
                </span>
              </label>
            ))}
          <button disabled={!chosen.length} onClick={batch}>
            {grant ? 'Выдать' : 'Отозвать'} · {chosen.length}
          </button>
        </details>
      )}
      {team.lead && (
        <details>
          <summary>Участники и результаты</summary>
          {!!team.people?.length && <WorkSearch label="Найти участника" query={query} setQuery={setQuery} />}
          {query && !team.people?.some(p=>matchesWorkSearch(query,p.name)) && <p>Совпадений нет.</p>}
          {team.people?.filter(p=>matchesWorkSearch(query,p.name)).map((p) => (
            <div key={p.id} className="pc-line">
              <strong>
                {p.name}
                {p.ended ? ' · выбыл' : ''}
              </strong>
              <Totals value={p.report} />
              {!p.lead && !p.ended && (
                <button
                  onClick={() => {
                    if (window.confirm('Прекратить участие «' + p.name + '» в команде «' + team.name + '»? Принятые приглашения сохранятся.'))
                      run({ action: 'remove', team: team.id, member: p.id });
                  }}
                >
                  Исключить
                </button>
              )}
            </div>
          ))}
        </details>
      )}
      {team.people
        ?.filter((p) => p.join && (p.lead ? data.boss : team.lead))
        .map((p) => (
          <label key={p.id}>
            Личная ссылка · {p.lead ? 'руководитель' : 'участник'}
            <input
              readOnly
              value={'https://t.me/' + data.bot + '?startapp=pm_' + data.clubId + '_' + p.join}
              onFocus={(e) => e.target.select()}
            />
          </label>
        ))}
      {(team.lead || data.boss) && (
        <details>
          <summary>{team.lead ? 'Пригласить участника' : 'Сменить руководителя'}</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (
                !team.lead &&
                !window.confirm(
                  'Завершить прежний состав и закрыть его ссылки? История и принятые приглашения сохранятся.',
                )
              )
                return;
              run({ ...base, action: team.lead ? 'invite' : 'replace', recipient }, () => setRecipient(''));
            }}
          >
            <label>
              Telegram ID получателя
              <input
                required
                inputMode="numeric"
                pattern="[1-9][0-9]*"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
              />
            </label>
            <button>Получить личную ссылку</button>
          </form>
        </details>
      )}
      {data.boss && (
        <button
          className="pc-danger"
          onClick={() => {
            if (window.confirm('Отключить команду? Новая запись прекратится.'))
              run({ ...base, action: 'disconnect' });
          }}
        >
          Отключить команду
        </button>
      )}
    </section>
  );
}
