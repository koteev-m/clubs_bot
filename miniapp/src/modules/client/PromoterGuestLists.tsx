import { Pencil, Trash2 } from 'lucide-react';
import { PromoBulk } from './PromoBulk';
import { useEffect, useId, useRef, useState } from 'react';
import { localDay, nightHours, time } from '../guest-cabinet/guest-format';
import { WorkPage, WorkSearch, matchesWorkSearch } from './WorkPage';
import { CommandState, RemoteState } from './OnboardingShared';
import { useCommand, useRemote } from './onboarding.hooks';
import { OnboardingError } from './onboarding.api';
import { GuestListRegistrationLink } from './GuestListRegistrationLink';
import { previewGuestNames } from './promoterGuestListNames';

export const PROMOTER_GUEST_LISTS_PERMISSION = 'client.club.promoter.guest_lists';
const statusLabels: Record<string, string> = {
  ADDED: 'В списке · приход не отмечен',
  PLANNED: 'В списке · приход не отмечен',
  INVITED: 'Приглашён',
  CONFIRMED: 'Подтвердил приглашение',
  ARRIVED: 'Пришёл',
  CHECKED_IN: 'Пришёл',
  LATE: 'Пришёл позднее',
  DENIED: 'Отказано во входе',
  NO_SHOW: 'Отмечена неявка',
  DECLINED: 'Отказался',
};

type Night = { id: string; date: string; start: string; end: string };
type List = { collecting?: boolean; id: string; title: string; nightId: string; date: string; version: string; editable: boolean };
type Entry = { id: string; name: string; status: string; editable: boolean; registered?: boolean };
type Detail = List & { entries: Entry[] };
type Overview = { timezone: string; nights: Night[]; lists: List[] };
type Mode = 'single' | 'bulk' | 'rename';

function nightOption(night: Night, timeZone: string, date: Intl.DateTimeFormat) {
  const start = date.format(new Date(night.start));
  const nextDay = localDay(night.start, timeZone) !== localDay(night.end, timeZone);
  const end = nextDay ? date.format(new Date(night.end)) + ' ' : '';
  return `${start} ${time(night.start, timeZone)}–${end}${time(night.end, timeZone)}`;
}

export function PromoterGuestLists({ credential, club, clubName, leave, reportPending, reportDirty, initialNight }: {
  initialNight?: string;
  credential: string;
  club: string;
  clubName: string;
  leave: () => void;
  reportPending: (pending: boolean) => void;
  reportDirty: (dirty: boolean) => void;
}) {
  const [selected, setSelected] = useState('');
  const [query, setQuery] = useState('');
  const [listsQuery,filterLists] = useState('');
  const [linkDraft, setLinkDraft] = useState(false);
  const [title, setTitle] = useState('');
  const [night, setNight] = useState('');
  const [mode, setMode] = useState<Mode>();
  const [entry, setEntry] = useState<Entry>();
  const [bulkDirty,setBulkDirty] = useState(false);
  const [raw, setRaw] = useState('');
  const [review, setReview] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const nightIntervalId = useId();
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const commandFeedback = useRef<HTMLDivElement>(null);
  const path = '/api/client/clubs/' + club + '/promoter/guest-lists';
  const readOptions = { retainOnForeground: true, retainOnFailure: true };
  const overview = useRemote<Overview>(credential, selected ? null : path, undefined, readOptions);
  const applyInitial=useRef(true);
  useEffect(()=>{
    if (overview.data && applyInitial.current) {
      applyInitial.current=false;
      if (initialNight && overview.data.nights.some(n=>n.id===initialNight)) setNight(initialNight);
    }
  },[initialNight,overview.data]);
  const timeZone = overview.data?.timezone;
  const nightDate = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', timeZone });
  const selectedNight = overview.data?.nights.find((option) => option.id === night);
  const view = useRemote<Detail>(credential, selected ? path + '/' + selected : null, undefined, readOptions);
  const command = useCommand<Detail>(credential);
  const blocked = command.blocked || linkBusy;
  const detail = view.data?.id === selected ? view.data : undefined;
  const fresh = Boolean(detail && !view.loading && !view.stale && !view.error);
  const draft = selected ? Boolean(bulkDirty || raw.trim() || linkDraft || mode === 'rename') : Boolean(title.trim() || (night && night!==initialNight));
  const matches=detail?.entries.filter(e=>matchesWorkSearch(query,e.name));
  const lists=overview.data?.lists.filter(list=>matchesWorkSearch(listsQuery,list.title,list.date));
  const preview = previewGuestNames(raw, detail?.entries.filter((item) => item.id !== entry?.id).map((item) => item.name) ?? [], mode === 'bulk');

  useEffect(() => {
    reportPending(blocked);
    return () => reportPending(false);
  }, [blocked, reportPending]);

  useEffect(() => {
    reportDirty(draft);
    return () => reportDirty(false);
  }, [draft, reportDirty]);

  useEffect(() => {
    if (mode==='bulk') document.querySelector<HTMLTextAreaElement>('.promoter-workspace .pc textarea')?.focus();
    else if (mode) editorHeading.current?.focus();
  }, [mode]);

  useEffect(() => {
    if (command.unknown || command.error) commandFeedback.current?.focus();
  }, [command.unknown, command.error]);

  function showEditor(next?: Mode, item?: Entry) {
    if (next && linkDraft && !window.confirm('Открыть редактор без сохранения условий для ссылки?')) return;
    setMode(next);
    setBulkDirty(false);
    setEntry(item);
    setRaw(item?.name ?? '');
    setReview(false);
    setConfirmed(false);
    setNotice('');
  }

  function back() {
    if (blocked || (draft && !window.confirm('Выйти без сохранения изменений?'))) return;
    if (mode) showEditor();
    else if (selected) {
      setQuery('');
      setSelected('');
      setNotice('');
    } else leave();
  }

  function submit(change: object, success: string) {
    command.run(path, change, (saved) => {
      if (!saved.id) return false;
      setSelected(saved.id);
      setQuery('');
      setTitle('');
      setNight('');
      showEditor();
      setNotice(success);
      view.refresh();
      return true;
    });
  }

  const edit = (action: string, fields: object, message: string) => {
    if (detail?.editable && fresh && !blocked) {
      submit({ action, listId: detail.id, expectedVersion: detail.version, ...fields }, message);
    }
  };

  const error = command.error instanceof OnboardingError ? command.error.code : '';
  const specialError = error === 'guest_list_duplicate_names' ? 'В списке появились совпадающие имена. Обновите список и проверьте предварительный просмотр.' :
    error === 'guest_list_full' ? 'В этом списке уже достигнут предел записей.' : '';

  return <WorkPage title={detail?.title ?? 'Гостевые списки'} subtitle={clubName} back={back} backDisabled={blocked} tools={detail && !mode?<button className="ob-button" type="button" onClick={()=>document.getElementById('promo-register')?.scrollIntoView({block:'start'})}>По ссылке</button>:!selected && overview.data && overview.data.lists.length>0 ?
      <button type="button" className="ob-button" onClick={()=>document.querySelector<HTMLInputElement>('#promo-new input')?.focus()}>+ Список</button>:undefined}>
    <div className="promoter-workspace">
      <RemoteState {...(selected ? view : overview)} />
      {notice && <p className="po-notice" role="status">{notice}</p>}
      {!selected && overview.data && <>
        {overview.data.lists.length>0 && <section className="po-card ob-card">
          <h2>Мои списки · {overview.data.lists.length}</h2>
          {overview.data.lists.length>4 && <WorkSearch label="Название списка или дата" query={listsQuery} setQuery={filterLists}/>}
          {!lists?.length && <p>Списков по этому запросу нет.</p>}
          <ul className="promoter-list">{lists?.map((list) => <li key={list.id}>
            <button className="ob-button" disabled={blocked} onClick={() => { setQuery('');setSelected(list.id); setNotice(''); }}>
              <strong>{list.title}</strong><span>{new Date(list.date + 'T00:00:00Z').toLocaleDateString('ru-RU', { timeZone: 'UTC' })}
               {list.collecting===false?' · запись закрыта':!list.editable?' · просмотр':''}</span>
            </button>
          </li>)}</ul>
         </section>}
        <form className="po-card ob-card promoter-form promo-new-list" id="promo-new" onSubmit={(event) => {
          event.preventDefault();
          if (night && title.trim() && !overview.stale && !overview.error && !blocked) {
            submit({ action: 'create', nightId: night, title: title.trim() }, 'Список создан.');
          }
        }}>
          <h2>Новый список</h2>
          {overview.data.nights.length === 0 && <p>Подготовленных операционных ночей пока нет.</p>}
          <fieldset className="ob-fields" disabled={blocked}>
            <label className="ob-field"><span>Операционная ночь</span>
              <select className="promoter-night-select" required value={night}
                aria-describedby={selectedNight ? nightIntervalId : undefined} onChange={(event) => setNight(event.target.value)}>
                <option value="">Выберите ночь</option>
                {overview.data.nights.map((value) => <option key={value.id} value={value.id}>
                  {nightOption(value, overview.data!.timezone, nightDate)}
                </option>)}
              </select>
            </label>
            {selectedNight && <p className="promoter-night-interval" id={nightIntervalId}>
              {nightHours({ startsAt: selectedNight.start, endsAt: selectedNight.end, timezone: overview.data.timezone })}
            </p>}
            <label className="ob-field"><span>Название списка</span>
              <input required maxLength={100} value={title} onChange={(event) => setTitle(event.target.value)} />
            </label>
            <button className="ob-button po-primary" disabled={!night || !title.trim() || overview.stale || Boolean(overview.error)}>
              Создать список
            </button>
          </fieldset>
        </form>
        {overview.data.lists.length===0 && <p className="work-muted">Списков пока нет.</p>}
      </>}
      {detail && <>
        {mode === 'bulk' && <div className="pc"><fieldset disabled={!fresh||blocked||!detail.editable||detail.collecting===false}>
          <PromoBulk finished={()=>{showEditor(); setNotice('Гости добавлены.');}} remaining={1000-detail.entries.length} dirty={setBulkDirty} existing={detail.entries.map(e=>e.name)}
            save={(names,allowDuplicates,done)=> command.run(path, {
              action:'add',listId:detail.id,expectedVersion:detail.version,names,allowDuplicates,
            },()=>{done();view.refresh();})}/>
          </fieldset></div>}
        {mode && mode !== 'bulk' && <form className="po-card ob-card promoter-form" onSubmit={(event) => {
          event.preventDefault();
          if (!review || !preview.valid || (preview.duplicates && !confirmed)) return;
          const names = preview.rows.map((row) => row.name);
          if (mode === 'rename' && entry) edit('rename_entry', { entryId: entry.id, name: names[0], allowDuplicates: confirmed }, 'Имя сохранено.');
          else edit('add', { names, allowDuplicates: confirmed }, 'Гости добавлены.');
        }}>
          <h2 ref={editorHeading} tabIndex={-1}>{mode === 'rename' ? 'Изменение имени' : 'Добавление гостя'}</h2>
          <fieldset className="ob-fields" disabled={blocked}>
            <label className="ob-field"><span>ФИО гостя</span>
              <input required value={raw} maxLength={80} onChange={(event) => {
                setRaw(event.target.value); setReview(false); setConfirmed(false);
              }} />
            </label>
            <button type="button" className="ob-button" disabled={!raw.trim()} onClick={() => setReview(true)}>Проверить ФИО</button>
            {review && <>
              <h3>Предпросмотр</h3>
              <ul className="promoter-list">{preview.rows.map((row) => <li key={row.line}>
                <strong>{row.name}</strong>
                {!row.valid && <span> · проверьте ФИО в строке {row.line}</span>}
                {row.duplicate && <span> · возможно, имя уже есть в списке</span>}
              </li>)}</ul>
              {!preview.valid && <p role="alert">{preview.tooLong ?
                'Текст слишком длинный. Разбейте его на несколько вставок до 5000 символов.' :
                'Проверьте отмеченные строки. За раз можно добавить от 1 до 50 имён.'}</p>}
              {preview.duplicates && <label className="promoter-duplicate-confirmation">
                <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
                Сохранить совпадающие имена отдельными записями
              </label>}
              <button className="ob-button po-primary" disabled={!fresh || !detail.editable || !preview.valid || (preview.duplicates && !confirmed)}>
                {mode === 'rename' ? 'Сохранить имя' : 'Подтвердить добавление'}
              </button>
            </>}
          </fieldset>
        </form>}
      </>}
      <div ref={commandFeedback} tabIndex={-1} hidden={!command.saving && !command.unknown && !command.error && (!command.success || Boolean(notice))}>
        {specialError && <p className="po-notice" role="alert">{specialError}</p>}
        <CommandState command={{ ...command, success: command.success && !notice, error: specialError ? undefined : command.error }} />
        {Boolean(command.error) && !blocked && <button type="button" className="ob-button" onClick={(selected ? view : overview).refresh}>
          Обновить данные
        </button>}
      </div>

      {detail &&
        <section className="po-card ob-card">
          <div className="work-row"><h2>Гости · {query ? matches?.length+' из ' : ''}{detail.entries.length}</h2>
          <span className="work-muted">Ночь {detail.date.split('-').reverse().join('.')}</span></div>
          {!detail.editable && <p>Список доступен для просмотра.</p>}
          {detail.collecting===false && <p>Новая запись закрыта.</p>}
          {detail.editable && detail.collecting!==false && !mode && <div className="work-pair">
            <button className="ob-button" disabled={!fresh || blocked} onClick={() => showEditor('single')}>Добавить гостя</button>
            <button className="ob-button" disabled={!fresh || blocked} onClick={() => showEditor('bulk')}>Вставить список ФИО</button>
          </div>}
          {detail.entries.length === 0 && <p>В списке пока нет гостей.</p>}
          {detail.entries.length>0 && <WorkSearch label="Найти гостя по имени или фамилии" placeholder="Имя или фамилия" query={query} setQuery={setQuery}/>}
          {query && !matches?.length && <p>Такого имени в списке нет.</p>}
          <ul className="promoter-list">{matches?.map((item) => <li className="ob-team-row promoter-guest" key={item.id}>
            <strong>{item.name}</strong>
            <small>{item.registered ? 'Самостоятельная запись' : 'Добавлен вручную'} · №{item.id}</small>
            <span>{statusLabels[item.status] ?? 'Статус ещё не отображается'}</span>
            {item.editable && !mode && <div className="promoter-guest-actions">
              <button className="ob-button" disabled={!fresh || blocked} aria-label={'Изменить ' + item.name} onClick={() => showEditor('rename', item)}><Pencil size={17} aria-hidden /></button>
              <button className="ob-button" disabled={!fresh || blocked} aria-label={'Удалить ' + item.name} onClick={() => {
                if (window.confirm('Удалить запись гостя «' + item.name + '» из списка? Запись №' + item.id)) edit('remove_entry', { entryId: item.id }, 'Гость удалён.');
              }}><Trash2 size={17} aria-hidden /></button>
            </div>}
          </li>)}</ul>
        </section>
      }
      {detail && !mode && <GuestListRegistrationLink credential={credential} key={detail.id}
        path={path + '/' + detail.id + '/registration'} editable={detail.editable && detail.collecting!==false} onPending={setLinkBusy} onDirty={setLinkDraft} />}
    </div>
  </WorkPage>;
}
