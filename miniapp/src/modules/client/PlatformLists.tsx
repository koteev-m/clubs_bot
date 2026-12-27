import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { useRemote } from './onboarding.hooks';
import { Field, RemoteState } from './OnboardingShared';
import { WorkSearch, matchesWorkSearch } from './WorkPage';
import { applicationLabels } from './onboarding.types';
import type {
  ClientSummary,
  ClubApplication,
  Page,
  PlatformClub,
} from './onboarding.types';
import './platform-lists.css';

// Keep navigation and filters in the authorized session, never cache directory data.
export function useDirectory(initial = '') {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState(initial);
  const [trail, setTrail] = useState<string[]>([]);
  const offset = useRef(0);
  return { query, setQuery, filter, setFilter, trail, setTrail, offset };
}

type DirectoryState = ReturnType<typeof useDirectory>;
type ListProps<T> = {
  credential: string;
  state: DirectoryState;
  open: (item: T) => void;
};

function Directory<T extends { id: string }>({
  credential,
  state,
  path,
  name,
  note,
  empty,
  filterLabel,
  choices,
  serverFilter,
  matches,
  render,
  title,
}: Omit<ListProps<T>, 'open'> & {
  path: string;
  name: string;
  title?: string;
  note?: string;
  empty: string;
  filterLabel: string;
  choices: Record<string, string>;
  serverFilter?: boolean;
  matches: (item: T) => boolean;
  render: (item: T) => ReactNode;
}) {
  const { query, setQuery, filter, setFilter, trail, setTrail, offset } = state;
  const cursor = trail.at(-1);
  const remote = useRemote<Page<T>>(
    credential,
    '/api/platform/onboarding/' + path + '/search',
    {
      limit: 50,
      ...(serverFilter ? { status: filter } : {}),
      ...(cursor ? { cursor } : {}),
    },
  );
  const root = useRef<HTMLElement>(null);
  const items = remote.data?.items;
  const next = remote.data?.nextCursor;
  const results = items?.filter(matches);
  // Restore only after the page is loaded. The shell resets its heading on navigation.
  useLayoutEffect(() => {
    const main = root.current?.closest('main');
    if (!main || !items) return;
    main.scrollTop = offset.current;
    const save = () => {
      offset.current = main.scrollTop;
    };
    main.addEventListener('scroll', save);
    return () => main.removeEventListener('scroll', save);
  }, [items, offset]);
  const page = (value: string[]) => {
    offset.current = 0;
    setTrail(value);
    root.current?.closest('main')?.scrollTo?.(0, 0);
  };
  return (
    <section className="po-directory" ref={root} aria-label={name}>
      {title && <h2>{title}</h2>}
      <div className="po-controls">
        <Field label={filterLabel}>
          <select
            aria-label={filterLabel}
            value={filter}
            onChange={(e) => {
              if (serverFilter) page([]);
              setFilter(e.target.value);
            }}
          >
            {Object.entries(choices).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Поиск на странице">
          <WorkSearch
            label="Поиск на странице"
            placeholder={path === 'clients' ? 'Организация' : 'Клуб или №'}
            query={query}
            setQuery={setQuery}
          />
        </Field>
      </div>
      {note && <p className="po-muted">{note}</p>}
      <RemoteState {...remote} />
      {items && results && (
        <>
          <p className="po-result-count" role="status">
            Страница {trail.length + 1} · {items.length} на странице
            {results.length !== items.length && ' · найдено ' + results.length}
          </p>
          {!items.length ? (
            <p className="po-card ob-card">{empty}</p>
          ) : (
            !results.length && (
              <p className="po-card ob-card">
                На этой странице совпадений нет.
              </p>
            )
          )}
          {results.map(render)}
        </>
      )}
      <div className="po-directory-pager">
        {trail.length > 1 && (
          <button className="ob-button" onClick={() => page([])}>
            В начало списка
          </button>
        )}
        {!!trail.length && (
          <button
            className="ob-button"
            onClick={() => page(trail.slice(0, -1))}
          >
            {trail.length === 1 ? 'В начало списка' : 'Предыдущая страница'}
          </button>
        )}
        {next && (
          <button className="ob-button" onClick={() => page([...trail, next])}>
            Следующая страница
          </button>
        )}
      </div>
    </section>
  );
}

export function organizationLabel(
  client: Pick<ClientSummary, 'active' | 'archived'>,
) {
  if (client.archived) return 'Организация в архиве';
  if (client.active === true) return 'Организация активна';
  return client.active === false
    ? 'Организация ожидает подтверждения'
    : 'Статус организации не указан';
}

export function OwnerClients(props: ListProps<ClientSummary>) {
  return (
    <Directory<ClientSummary>
      {...props}
      path="clients"
      name="Организации"
      empty="В этом списке организаций пока нет."
      note="Статус организации и доступы людей проверяются отдельно."
      serverFilter
      filterLabel="Список организаций"
      choices={{
        active: 'Вне архива',
        archived: 'В архиве',
        all: 'Все организации',
      }}
      matches={(client) =>
        matchesWorkSearch(
          props.state.query,
          client.name,
          client.id,
          organizationLabel(client),
        )
      }
      render={(client) => (
        <button
          key={client.id}
          className="po-card ob-row po-result"
          onClick={() => props.open(client)}
        >
          <strong>{client.name}</strong>
          <small>{organizationLabel(client)}</small>
          {client.activeMembers !== undefined && (
            <small>Активных пользователей: {client.activeMembers}</small>
          )}
          <ChevronRight aria-hidden size={17} />
        </button>
      )}
    />
  );
}

export function OwnerClubs(props: ListProps<PlatformClub>) {
  return (
    <Directory<PlatformClub>
      {...props}
      path="clubs"
      name="Заведения платформы"
      empty="Заведений клиентов пока нет."
      note="Готовность внутренних операций проверяется в рабочем кабинете клуба."
      filterLabel="Публикация на странице"
      choices={{ '': 'Все клубы', yes: 'Опубликованные', no: 'Без публикации' }}
      matches={(club) =>
        (!props.state.filter ||
          (props.state.filter === 'yes'
            ? club.published === true
            : club.published === false)) &&
        matchesWorkSearch(
          props.state.query,
          club.name,
          club.clientName,
          club.id,
        )
      }
      render={(club) => (
        <section key={club.id} className="po-card po-club-line">
          <h2>{club.name}</h2>
          <div className="po-club-guest-status">
            <span className="po-muted">Для гостей</span>
            <strong data-live={club.published}>
              {club.published === true
                ? 'Опубликован'
                : club.published === false
                  ? 'Не опубликован'
                  : 'Статус не указан'}
            </strong>
          </div>
          <p>
            {organizationLabel({
              archived: club.clientArchived,
              active: club.clientActive,
            })}
          </p>
          <button
            type="button"
            aria-label={'Клубы организации «' + club.clientName + '»'}
            onClick={() => props.open(club)}
          >
            {club.clientName}
            <ChevronRight size={17} aria-hidden />
          </button>
        </section>
      )}
    />
  );
}

export function OwnerApplications(props: ListProps<ClubApplication>) {
  return (
    <Directory<ClubApplication>
      {...props}
      path="applications"
      name="Заявки"
      title="История заявок"
      empty="Заявок пока нет"
      filterLabel="Статус на странице"
      choices={{ '': 'Все заявки', ...applicationLabels }}
      matches={(application) =>
        (!props.state.filter || props.state.filter === application.status) &&
        matchesWorkSearch(
          props.state.query,
          application.id,
          application.venueName,
          application.clientName,
        )
      }
      render={(application) => (
        <button
          key={application.id}
          className="po-card ob-row po-result"
          onClick={() => props.open(application)}
        >
          <strong>{application.venueName || 'Черновик без названия'}</strong>
          <small>
            №{application.id} · {applicationLabels[application.status]}
          </small>
          <small>{application.clientName}</small>
          <ChevronRight aria-hidden size={17} />
        </button>
      )}
    />
  );
}
