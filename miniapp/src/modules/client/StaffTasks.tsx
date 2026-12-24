import { FormEvent, useEffect, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { CommandState, RemoteState, Shell } from './OnboardingShared';
import { useCommand, useRemote } from './onboarding.hooks';
import { StaffTaskPhoto, TaskPhotoPicker, useStaffTaskPhotos } from './StaffTaskPhotos';
import './staff-tasks.css';

type Status = 'PENDING' | 'IN_PROGRESS' | 'REVIEW' | 'COMPLETED' | 'CANCELLED';
type Task = {
  id: string; title: string; status: Status; version: string; author: string; assignee: string;
  authorAvailable: boolean; assigneeAvailable: boolean; acceptedAt?: string; dueAt?: string;
  overdue: boolean; returned: boolean;
};
type Recipient = { id: string; role: string; name: string };
type List = { timezone: string; mine: Task[]; issued: Task[]; recipients: Recipient[] };
type TaskEvent = {version: string; kind: string; at: string; actorName?: string; note?: string; photos: string[]};
type Detail = {
  task: Task; description: string; timezone: string; isAssignee: boolean; isAuthor: boolean;
  blockedByChildren: boolean; children: Task[]; recipients: Recipient[]; events: TaskEvent[];
};

const titles: Record<Status, string> = {
  PENDING: 'Ожидает принятия', IN_PROGRESS: 'В работе', REVIEW: 'На проверке', COMPLETED: 'Завершено', CANCELLED: 'Отменено',
};
const roles: Record<string, string> = {
  NETWORK_MANAGER: 'Управляющий сети', CLUB_MANAGER: 'Управляющий клуба',
  FLOOR_MANAGER: 'Менеджер', ENTRANCE_MANAGER: 'Менеджер · входная группа', FINANCE_MANAGER: 'Менеджер · финансы', PROMOTER: 'Промоутер',
};
const events: Record<string, string> = {
  ACCEPTED: 'Задача принята', SUBMITTED: 'Результат отправлен на проверку', RETURNED: 'Возвращено на доработку',
  COMPLETED: 'Результат принят', CANCELLED: 'Поручение отменено', PARENT_CANCELLED: 'Остановлено после отмены вышестоящего поручения',
};

export const staffTasksPath = (club: string) => `/api/client/clubs/${club}/staff-tasks`;

export function StaffTasksEntry({ due, open }: { due: number; open: () => void }) {
  return <button type="button" className="ob-button task-entry" onClick={open}>
    <ClipboardList size={18} aria-hidden /> Поручения
    {Boolean(due) && <strong className="task-count" aria-label={`Ожидают принятия: ${due}`}>{due}</strong>}
  </button>;
}

function time(value: string, timezone: string) {
  return new Intl.DateTimeFormat('ru-RU', { timeZone: timezone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
}

function wallClockDate(value: string, zone: string): string {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const wall = (timestamp: number) => {
    const parts = Object.fromEntries(format.formatToParts(new Date(timestamp)).map(part => [part.type, part.value]));
    return Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`);
  };
  const desired = Date.parse(value + ':00Z');
  if (!Number.isFinite(desired)) throw new Error('Укажите дату и время.');
  const offsets = new Set([desired - 86_400_000, desired, desired + 86_400_000].map(at => wall(at) - at));
  const matches = [...offsets].map(offset => desired - offset).filter(at => wall(at) === desired);
  if (matches.length !== 1) throw new Error('Это время неоднозначно в часовом поясе клуба. Выберите другое время.');
  return new Date(matches[0]).toISOString();
}

export default function StaffTasks({ credential, club, name, leave, reportDirty, reportPending, initialTask }: {
  initialTask?: string;
  credential: string; club: string; name: string; leave: () => void;
  reportDirty: (dirty: boolean) => void; reportPending: (pending: boolean) => void;
}) {
  const root = staffTasksPath(club);
  const [selected, setSelected] = useState<string | undefined>(initialTask);
  const [parents, setParents] = useState<string[]>([]);
  const [compose, setCompose] = useState(false);
  const [returning, setReturning] = useState(false);
  const [note, setNote] = useState('');
  const [formDirty, setFormDirty] = useState(false);
  const [tab, setTab] = useState<'mine' | 'issued'>('mine');
  const list = useRemote<List>(credential, root);
  const path = selected ? root + '/' + selected : undefined;
  const detail = useRemote<Detail>(credential, path ?? null);
  const view = detail.data;
  const task = view?.task;
  const draft = useStaffTaskPhotos(credential, path, task?.version);
  const command = useCommand<{id: string; version: string}>(credential, { preserveUnknownOnRetryFailure: true });
  const dirty = formDirty || !!note.trim() || draft.items.length > 0 || draft.waiting > 0;
  const busy = command.blocked || draft.busy;
  useEffect(() => {
    reportDirty(dirty);
    return () => reportDirty(false);
  }, [dirty, reportDirty]);
  useEffect(() => {
    reportPending(busy);
    return () => reportPending(false);
  }, [busy, reportPending]);

  function clearEditor() {
    draft.clear();
    setNote('');
    setReturning(false);
    setCompose(false);
    setFormDirty(false);
  }
  function back() {
    if (command.saving || draft.busy) return;
    if (command.unknown) {
      if (window.confirm('Результат пока неизвестен. Уйти и проверить актуальное состояние при следующем открытии?')) leave();
      return;
    }
    if (dirty && !window.confirm('Уйти без сохранения изменений?')) return;
    if (compose || returning) { clearEditor(); return; }
    clearEditor();
    if (selected) {
      setSelected(parents.at(-1));
      setParents(previous => previous.slice(0, -1));
    } else leave();
  }
  function openTask(id: string, from?: string) {
    if (busy || (dirty && !window.confirm('Уйти без сохранения изменений?'))) return;
    clearEditor();
    if (from) setParents(previous => [...previous, from]);
    setSelected(id);
  }
  function run(action: string, fields?: object) {
    if (!path || !task || detail.stale || busy) return;
    command.run(path, { action, expectedVersion: task.version, ...fields }, () => {
      clearEditor();
      detail.refresh();
      list.refresh();
    });
  }
  function saveTask(data: object) {
    if (busy) return;
    if (path && task) {
      if (detail.stale) return;
      command.run(path, { action: 'delegate', expectedVersion: task.version, ...data }, () => {
        clearEditor(); detail.refresh(); list.refresh();
      });
    } else {
      command.run(root, { action: 'create', ...data }, ({ id }) => {
        clearEditor(); setTab('issued'); setSelected(id); list.refresh();
      });
    }
  }
  const timezone = view?.timezone ?? list.data?.timezone;
  const recipients = (selected ? view?.recipients : list.data?.recipients) ?? [];
  const pending = list.data?.mine?.filter(item => item.status === 'PENDING').length ?? 0;
  return <Shell title={compose ? (selected ? 'Делегировать поручение' : 'Новое поручение') : 'Поручения'}
    subtitle={name} back={back} backDisabled={command.saving || draft.busy} compact>
    <div className="task-workspace">
      {!selected && <RemoteState {...list} />}
      {!!selected && <RemoteState {...detail} />}
      {compose && timezone && <TaskComposer recipients={recipients} timezone={timezone} disabled={busy}
        dirty={setFormDirty} save={saveTask} />}
      {!selected && !compose && list.data && <>
        <nav className="task-buttons" aria-label="Списки поручений">
          <button type="button" className="ob-button" aria-pressed={tab === 'mine'} onClick={() => setTab('mine')}>Мои поручения
            {pending > 0 && <strong className="task-count" aria-label={`Ожидают принятия: ${pending}`}>{pending}</strong>}</button>
          <button type="button" className="ob-button" aria-pressed={tab === 'issued'} onClick={() => setTab('issued')}>Поставленные поручения</button>
        </nav>
        {recipients.length > 0 && <button type="button" className="ob-button" onClick={() => setCompose(true)}>Поставить поручение</button>}
        <TaskList rows={list.data[tab]} timezone={list.data.timezone} open={openTask} />
      </>}
      {!compose && task && view && path && <>
        <section className="ob-card task-card">
          <h2>{task.title}</h2>
          <TaskStatus task={task} />
          <p className="task-text">{view.description}</p>
          <p>Автор: {task.author}{!task.authorAvailable && ' · назначение недоступно'}</p>
          <p>Исполнитель: {task.assignee}{!task.assigneeAvailable && ' · назначение недоступно'}</p>
          {task.acceptedAt && <p>Принято {time(task.acceptedAt, view.timezone)}</p>}
          {task.dueAt && <p>Срок {time(task.dueAt, view.timezone)} · {view.timezone}</p>}
        </section>
        {view.children.length > 0 && <section className="ob-card task-card">
          <h3>Подзадачи</h3>
          <TaskList rows={view.children} timezone={view.timezone} open={id => openTask(id, task.id)} />
        </section>}
        {view.isAssignee && task.status === 'PENDING' && <button type="button" className="ob-button"
          disabled={busy} onClick={() => run('accept')}>Принять задачу</button>}
        {view.isAssignee && task.status === 'IN_PROGRESS' && <>
          {recipients.length > 0 && <button type="button" className="ob-button" disabled={busy}
            onClick={() => { if (!dirty || window.confirm('Сбросить черновик результата и открыть делегирование?')) { clearEditor(); setCompose(true); } }}>Делегировать подзадачу</button>}
          <form className="ob-card task-card" onSubmit={event => {
            event.preventDefault();
            if (!draft.awaiting && !view.blockedByChildren) run('submit', { note: note.trim(), photos: draft.ids });
          }}>
            <h3>Сдать результат</h3>
            <label>Комментарий <small>необязательно</small>
              <textarea maxLength={2000} value={note} disabled={busy} onChange={event => setNote(event.target.value)} /></label>
            <TaskPhotoPicker draft={draft} disabled={command.blocked} />
            {view.blockedByChildren && <p>Сначала завершите или отмените открытые подзадачи.</p>}
            <p className="po-muted">Результат поступит автору на проверку.</p>
            <button className="ob-button" disabled={busy || draft.awaiting || view.blockedByChildren}>Выполнено — отправить на проверку</button>
          </form>
        </>}
        {view.isAuthor && task.status === 'REVIEW' && <section className="ob-card task-card">
          <button type="button" className="ob-button" disabled={busy || returning} onClick={() => run('complete')}>Принять результат</button>
          {!returning ? <button type="button" className="ob-button" disabled={busy} onClick={() => setReturning(true)}>Вернуть на доработку</button>
            : <form onSubmit={event => { event.preventDefault(); run('return', { note: note.trim() }); }}>
              <label>Замечание <textarea value={note} maxLength={2000} required disabled={busy}
                onChange={event => setNote(event.target.value)} /></label>
              <button className="ob-button" disabled={busy || !note.trim()}>Вернуть с замечанием</button>
            </form>}
        </section>}
        {view.isAuthor && task.status !== 'COMPLETED' && task.status !== 'CANCELLED' && <button type="button"
          className="ob-button" disabled={busy} onClick={() => {
            if (window.confirm('Отменить поручение и остановить его незавершённые подзадачи?')) run('cancel');
          }}>Отменить поручение</button>}
        {view.events.length > 0 && <section className="ob-card task-card">
          <h3>История</h3>
          <ol className="task-history">
            {view.events.map(item => <li key={item.version}>
              <strong>{events[item.kind]}</strong>
              <div className="task-event-byline">
                {item.actorName && <span>{item.actorName} · </span>}
                <time dateTime={item.at}>{time(item.at, view.timezone)}</time>
              </div>
              {item.note && <p className="task-text">{item.note}</p>}
              {item.photos.length > 0 && <ol className="task-photos">{item.photos.map((id, index) =>
                <StaffTaskPhoto key={id} credential={credential} path={path + '/photos/' + id} index={index} />)}</ol>}
            </li>)}
          </ol>
        </section>}
      </>}
      <CommandState command={command} refresh={() => { detail.refresh(); list.refresh(); }} />
    </div>
  </Shell>;
}

function TaskStatus({ task }: { task: Task }) {
  return <div className="task-meta">
    <span>{titles[task.status]}</span>
    {task.returned && <strong>Возвращено</strong>}
    {task.overdue && <strong>Просрочено</strong>}
  </div>;
}
function TaskList({ rows, timezone, open }: { rows: Task[]; timezone: string; open: (id: string) => void }) {
  return rows.length ? <ul className="task-list">
    {rows.map(item => <li key={item.id}><button type="button" className="ob-button" onClick={() => open(item.id)}>
      <strong>{item.title}</strong><TaskStatus task={item} />
      {item.acceptedAt && <small>Принято {time(item.acceptedAt, timezone)}</small>}
      {item.dueAt && <small>До {time(item.dueAt, timezone)}</small>}
    </button></li>)}
  </ul> : <p>Поручений пока нет.</p>;
}

function TaskComposer({ recipients, timezone, disabled, dirty, save }: {
  recipients: Recipient[]; timezone: string; disabled: boolean; dirty: (value: boolean) => void; save: (data: object) => void;
}) {
  const [error, setError] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const title = String(data.get('title')).trim();
    const description = String(data.get('description')).trim();
    const [assignee, role] = String(data.get('recipient')).split(':');
    const due = String(data.get('due'));
    if (!title || !description || !assignee || !role) { setError('Заполните название, описание и исполнителя.'); return; }
    try {
      setError('');
      save({ title, description, assignee, role, ...(due ? { dueAt: wallClockDate(due, timezone) } : {}) });
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Проверьте срок поручения.'); }
  }
  return <form className="ob-card task-card" onChange={() => dirty(true)} onSubmit={submit}>
    <fieldset disabled={disabled}>
      <label>Название <input name="title" required maxLength={120} /></label>
      <label>Ожидаемый результат <textarea name="description" required maxLength={2000} /></label>
      <label>Исполнитель <select name="recipient" required defaultValue="">
        <option value="" disabled>Выберите сотрудника</option>
        {recipients.map(person => <option key={person.id + ':' + person.role} value={person.id + ':' + person.role}>
          {person.name} · {roles[person.role] ?? person.role}
        </option>)}
      </select></label>
      <label>Срок <small>необязательно · {timezone}</small>
        <input type="datetime-local" name="due" min="2000-01-01T00:00" max="2199-12-31T23:59" /></label>
      {error && <p role="alert">{error}</p>}
      <button className="ob-button">Поставить поручение</button>
    </fieldset>
  </form>;
}
