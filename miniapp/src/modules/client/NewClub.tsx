import { useEffect, useState } from 'react';
import { onboardingRequest, authorityLost } from './onboarding.api';
import { useCommand, useRemote } from './onboarding.hooks';
import { CommandState, Field, RemoteState, Shell } from './OnboardingShared';
import TemplateSummary from './TemplateSummary';
import {
  keys,
  sections,
  latest,
  type Library,
  type Revision,
} from './templateConfig';
import { locationPresentation, timezoneLabel } from './profilePresentation';
import {
  ClubApplication,
  ClubProfile,
  LocationCity,
  NewVenueFields,
  OnboardingContext,
} from './onboarding.types';

export const blankNewVenue: NewVenueFields = {
  venueName: '',
  countryCode: '',
  cityId: '',
  address: '',
  cityQuery: '',
  cityLabel: '',
};

/** Form and command belong to ClientWorkspace memory, so navigation cannot mint a second intent. */
export default function NewClub({
  credential,
  clientId,
  value,
  onChange,
  previous,
  openTemplates,
  command,
  back,
  saved,
}: {
  credential: string;
  clientId: string;
  value: NewVenueFields;
  onChange: (value: NewVenueFields) => void;
  previous?: ClubApplication;
  openTemplates: () => void;
  command: ReturnType<typeof useCommand<ClubProfile>>;
  back: () => void;
  saved: (club: ClubProfile) => void;
}) {
  const countries = useRemote<{ countries: { code: string; name: string }[] }>(
    credential,
    '/api/client/locations',
  );
  const context = useRemote<OnboardingContext>(
    credential,
    '/api/client/clients/' + clientId + '/onboarding',
  );
  const path = '/api/client/clients/' + clientId + '/templates';
  const eligible =
    !previous && context.data?.businessOwner && context.data.id === clientId;
  const [choosing, setChoosing] = useState(false);
  const [revisionId, choose] = useState('');
  const library = useRemote<Library>(
    credential,
    choosing && eligible ? path : null,
  );
  const options = latest(
    library.data?.clientId === clientId ? library.data.revisions : [],
    true,
  );
  const selected = options.find((row) => row.id === revisionId);
  type Preview = {
    previewId: string;
    revision: Revision;
    venue: {
      venueName: string;
      address: string;
      city: string;
      timezone: string;
      region: string;
    };
  };
  const preview = useCommand<Preview>(credential);
  const [review, setReview] = useState<Preview>();
  const venue = {
    venueName: value.venueName,
    countryCode: value.countryCode,
    cityId: value.cityId,
    address: value.address,
  };
  const blocked = command.blocked || preview.blocked;
  const toForm = () => {
    if (blocked) return;
    setReview(undefined);
    command.reset();
    preview.reset();
    library.refresh();
  };
  const [cities, setCities] = useState<LocationCity[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [searched, setSearched] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [validation, setValidation] = useState('');
  const query = value.cityQuery ?? previous?.city ?? '';
  useEffect(() => {
    setCities([]);
    setSearched(false);
    setSearchError(false);
    if (!value.countryCode || query.trim().length < 2 || value.cityId) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      onboardingRequest<{ cities: LocationCity[]; hasMore: boolean }>(
        credential,
        '/api/client/locations/search',
        {
          body: { countryCode: value.countryCode, query: query.trim() },
          signal: controller.signal,
        },
      )
        .then((result) => {
          if (controller.signal.aborted) return;
          setCities(result.cities);
          setHasMore(result.hasMore);
          setSearched(true);
        })
        .catch((error) => {
          if (!controller.signal.aborted && !authorityLost(error))
            setSearchError(true);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      setSearching(false);
    };
  }, [credential, value.countryCode, query, value.cityId]);
  if (context.loading || context.error)
    return (
      <Shell
        title="Создать заведение"
        back={back}
        backDisabled={command.saving}
      >
        <RemoteState {...context} />
      </Shell>
    );
  if (context.data?.canCreate !== true)
    return (
      <Shell
        title="Создать заведение"
        back={back}
        backDisabled={command.saving}
      >
        <p>
          Для создания нового заведения владелец платформы должен подтвердить
          владельца бизнеса.
        </p>
      </Shell>
    );
  if (
    choosing &&
    (!eligible || authorityLost(command.error) || authorityLost(preview.error))
  )
    return (
      <Shell title="Создать заведение" back={back}>
        <p role="alert">
          Доступ к шаблону изменился. Вернитесь в кабинет владельца.
        </p>
      </Shell>
    );
  if (review) {
    const target = review.venue;
    const fresh =
      selected?.id === review.revision.id &&
      !library.stale &&
      !library.loading &&
      !library.error;
    return (
      <Shell title="Проверьте настройки" back={toForm} backDisabled={blocked}>
        <div className="ct">
          <section className="po-card ob-card">
            <span className="ct-tag">Новое заведение · Черновик</span>
            <h2>{target.venueName}</h2>
            <p>
              {locationPresentation(target.city, target.region).label},{' '}
              {target.address}
            </p>
            <small className="po-muted">{timezoneLabel(target.timezone)}</small>
          </section>
          <RemoteState {...library} />
          {fresh && <TemplateSummary revision={review.revision} />}
          {!fresh && !library.loading && !library.error && (
            <p role="alert">Шаблон изменился. Выберите версию заново.</p>
          )}
          <p className="ct-hint">
            Создастся отдельный непубличный клуб. Публикация для гостей и
            бронирование останутся выключены. Изменения шаблона не затронут этот
            клуб. Проверка действует 15 минут.
          </p>
          <button
            className="po-primary"
            disabled={blocked || !fresh || Boolean(command.error)}
            onClick={() =>
              command.run(
                path + '/apply',
                {
                  revisionId: review.revision.id,
                  venue,
                  previewId: review.previewId,
                  confirmed: true,
                },
                saved,
              )
            }
          >
            {command.saving ? 'Создаём…' : 'Подтвердить и создать'}
          </button>
          <button className="ob-button" disabled={blocked} onClick={toForm}>
            Изменить выбор
          </button>
          <CommandState command={command} />
        </div>
      </Shell>
    );
  }
  return (
    <Shell
      title="Создать заведение"
      subtitle="Заведение сохранится непубличным. Подключение бота и бронирование не включаются автоматически."
      back={back}
      backDisabled={command.saving}
    >
      {previous && (
        <p className="po-notice">
          Использованы данные сохранённой заявки №{previous.id}. Прежний
          комментарий и исходные сведения остаются в истории. Подтвердите город
          из справочника.
        </p>
      )}
      {eligible && (
        <section className="po-card ob-card ct">
          <h2>Начальные настройки</h2>
          {!choosing ? (
            <>
              <p className="ct-hint">
                Можно начать с нуля или использовать готовые настройки сети.
              </p>
              <button
                className="ob-button"
                disabled={blocked}
                onClick={() => {
                  if (blocked) return;
                  command.reset();
                  setValidation('');
                  setChoosing(true);
                }}
              >
                Выбрать шаблон
              </button>
            </>
          ) : (
            <>
              <RemoteState {...library} />
              {library.data && options.length > 0 && (
                <Field label="Опубликованный шаблон">
                  <select
                    value={revisionId}
                    disabled={blocked}
                    onChange={(e) => {
                      choose(e.target.value);
                      preview.reset();
                    }}
                  >
                    <option value="">Выберите версию</option>
                    {options.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name} · Версия {row.version}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {library.data && !options.length && (
                <p>В сети пока нет опубликованных шаблонов.</p>
              )}
              {selected && (
                <p className="ct-hint">
                  {keys
                    .filter((key) => selected.settings[key])
                    .map((key) => sections[key])
                    .join(' · ')}
                </p>
              )}
              <button
                className="ob-button"
                disabled={blocked}
                onClick={openTemplates}
              >
                Шаблоны заведений
              </button>
              <button
                className="ob-button"
                disabled={blocked}
                onClick={() => {
                  setChoosing(false);
                  choose('');
                  preview.reset();
                }}
              >
                Начать с нуля
              </button>
            </>
          )}
        </section>
      )}
      <RemoteState {...countries} />
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (blocked) return;
          if (
            !value.venueName.trim() ||
            !value.address.trim() ||
            !value.countryCode ||
            !value.cityId
          ) {
            setValidation(
              'Укажите название, страну, город из списка и полный адрес.',
            );
            return;
          }
          setValidation('');
          if (choosing) {
            if (!selected || !eligible || library.stale) {
              setValidation(
                'Выберите опубликованный шаблон или начните с нуля.',
              );
              return;
            }
            preview.run(path + '/preview', { revisionId, venue }, (result) =>
              setReview(result),
            );
            return;
          }
          command.run(
            '/api/client/clients/' + clientId + '/clubs',
            { ...venue, ...(previous ? { applicationId: previous.id } : {}) },
            saved,
          );
        }}
      >
        <fieldset className="ob-fields" disabled={blocked}>
          <Field label="Название заведения">
            <input
              value={value.venueName}
              maxLength={255}
              required
              onChange={(event) =>
                onChange({ ...value, venueName: event.target.value })
              }
            />
          </Field>
          <Field label="Страна">
            <select
              aria-label="Страна"
              value={value.countryCode}
              required
              onChange={(event) =>
                onChange({
                  ...value,
                  countryCode: event.target.value,
                  cityId: '',
                  cityQuery: '',
                  cityLabel: '',
                })
              }
            >
              <option value="">Выберите страну</option>
              {countries.data?.countries.map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Город">
            <input
              value={query}
              required
              maxLength={128}
              placeholder="Введите название города"
              onChange={(event) =>
                onChange({
                  ...value,
                  cityQuery: event.target.value,
                  cityId: '',
                  cityLabel: '',
                })
              }
            />
          </Field>
          {searching && <p role="status">Ищем город…</p>}
          {searchError && (
            <p role="alert">
              Не удалось найти город. Измените запрос, чтобы повторить поиск.
            </p>
          )}
          {cities.length > 0 && (
            <Field label="Город и регион">
              <select
                aria-label="Город и регион"
                value={value.cityId}
                onChange={(event) => {
                  const city = cities.find(
                    (item) => item.id === event.target.value,
                  );
                  if (city)
                    onChange({
                      ...value,
                      cityId: city.id,
                      cityQuery: city.name,
                      cityLabel: locationPresentation(city.name, city.region)
                        .label,
                    });
                }}
              >
                <option value="">Выберите город и регион</option>
                {cities.map((city) => (
                  <option key={city.id} value={city.id}>
                    {locationPresentation(city.name, city.region).label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {hasMore && !value.cityId && (
            <p>Найдено много городов. Уточните название.</p>
          )}
          {searched && cities.length === 0 && !value.cityId && (
            <p role="alert">
              Город не найден. Уточните страну или написание. Если города нет в
              справочнике, обратитесь к владельцу платформы для уточнения
              местоположения.
            </p>
          )}
          {value.cityId && (
            <p role="status">
              Выбрано: {value.cityLabel}. Часовой пояс определяется по этому
              городу.
            </p>
          )}
          <Field label="Полный адрес">
            <input
              value={value.address}
              maxLength={512}
              required
              placeholder="Улица, дом, корпус и помещение, если нужны"
              onChange={(event) =>
                onChange({ ...value, address: event.target.value })
              }
            />
          </Field>
        </fieldset>
        {validation && (
          <p role="alert" className="po-notice">
            {validation}
          </p>
        )}
        <button className="po-primary" type="submit" disabled={blocked}>
          {choosing
            ? 'Проверить и продолжить'
            : command.saving
              ? 'Создаём заведение…'
              : 'Создать заведение'}
        </button>
        <CommandState command={command} />
      </form>
      {choosing && <CommandState command={preview} refresh={library.refresh} />}
      <p className="po-muted">
        Города и часовые пояса:{' '}
        <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">
          GeoNames
        </a>
        . Ввод обрабатывается сервером платформы.
      </p>
    </Shell>
  );
}
