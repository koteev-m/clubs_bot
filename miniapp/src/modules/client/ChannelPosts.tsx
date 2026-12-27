import { WorkPage } from './WorkPage';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronRight, Clock3, Megaphone, Plus, Send, Users } from 'lucide-react';
import { useTelegram } from '../../app/providers/TelegramProvider';
import { CommandState, RemoteState, } from './OnboardingShared';
import { useCommand, useRemote } from './onboarding.hooks';
import { OnboardingError } from './onboarding.api';
import './ChannelPosts.css';

type Person = { name: string; source: string; role: 'NETWORK_MANAGER' | 'CLUB_MANAGER' | 'FLOOR_MANAGER';
  canGrant: boolean; granted: boolean; delegation: boolean };
type Receipt = { id: string; author: string; timezone: string; text: string; stage: 'SENT' | 'SENDING' | 'REJECTED' | 'UNKNOWN'; at: string };
type Target = { key: string; title?: string; username?: string | null; network: boolean };
type Channel = Target & { title: string; history: Receipt[];
  access: { version?: string; people?: Person[] } };
type Overview = { owner: boolean; published: boolean; channels: Channel[];
  items?: { id: string; title: string }[]; selection?: Target };
type Preview = { id: string; text: string; url: string; photo?: string; title: string; expires: string };
type Page = 'list' | 'connect' | 'compose' | 'preview' | 'result' | 'permissions' | 'history' | 'disconnect';

const roles = { NETWORK_MANAGER: 'Управляющий сети', CLUB_MANAGER: 'Управляющий клуба', FLOOR_MANAGER: 'Менеджер' };
const status = { SENT: 'Опубликовано', REJECTED: 'Telegram отклонил пост', UNKNOWN: 'Результат неизвестен',
  SENDING: 'Ожидаем подтверждения' };
const styles = { INVITE: 'Приглашаем на вечеринку!', DANCE: 'Встречаемся на танцполе!',
  CUSTOM: 'Свой текст', BRIEF: 'Без вступления' };
const maxIntro = 600;
export const channelPath = (club: string) => '/api/client/clubs/' + club + '/channel-posts';

function channelLabel(item: Target, all: Target[]) {
  const label = item.network ? 'Канал сети' : 'Канал клуба';
  const identity = (value?: string | null) => value?.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/gu, ' ').trim().toLowerCase() || '';
  const same = all.filter(other => other.key !== item.key && other.network === item.network &&
    identity(other.title) === identity(item.title) && identity(other.username) === identity(item.username));
  const handle = item.username ? ' · @' + item.username : '';
  if (!same.length) return label + handle;
  let length = 8;
  while (length < item.key.length && same.some(other => other.key.startsWith(item.key.slice(0, length)))) length++;
  return label + handle + ' · ' + item.key.slice(0, length).toUpperCase();
}

function receiptTime({ at, timezone }: Receipt) {
  const date = new Date(at);
  const format = (timeZone: string) => date.toLocaleString('ru-RU', {
    dateStyle: 'short', timeStyle: 'short', hour12: false, timeZone,
  });
  try {
    return format(timezone);
  } catch (error) {
    if (error instanceof RangeError) return format('UTC') + ' UTC';
    throw error;
  }
}

function Delivery({ receipt }: { receipt: Receipt }) {
  const confirmed = receipt.stage === 'SENT';
  return <div className="cp-receipt">
    <strong>{confirmed ? <Check size={18} /> : <Clock3 size={18} />}{status[receipt.stage]}</strong>
    <span>Автор · <bdi>{receipt.author}</bdi></span>
    <small>{confirmed ? 'Публикация' : 'Попытка'} · <time dateTime={receipt.at}>
      {receiptTime(receipt)}</time></small>
    <p>{receipt.text}</p>
    {!confirmed && <small>{receipt.stage === 'REJECTED'
      ? 'Проверьте права бота в канале и подготовьте новый пост.'
      : 'Проверьте канал в Telegram. Повторная отправка заблокирована, чтобы избежать дубля.'}</small>}
  </div>;
}

export function ChannelPosts({ club, name, credential, back, reportPending }: {
  club: string; name: string; credential: string; back: () => void; reportPending: (busy: boolean) => void;
}) {
  const app = useTelegram();
  const path = channelPath(club);
  const remote = useRemote<Overview>(credential, path, undefined, { retainOnForeground: true });
  const command = useCommand<Preview & Receipt>(credential);
  const [page, go] = useState<Page>('list');
  const [key, choose] = useState('');
  const [night, pick] = useState('');
  const [style, compose] = useState<keyof typeof styles>('INVITE');
  const [manual, edit] = useState('');
  const intro = style === 'BRIEF' ? '' : style === 'CUSTOM' ? manual : styles[style];
  const [preview, show] = useState<Preview>();
  const [receipt, acknowledge] = useState<Receipt>();
  const [expired, expire] = useState(false);
  const surface = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    surface.current?.closest('main')?.scrollTo?.(0, 0);
  }, [page]);
  const data = remote.data;
  const channel = data?.channels.find(item => item.key === key);
  const pending = command.saving;
  const selection = data?.selection;
  const targets = [...(data?.channels ?? []), ...(selection?.title ? [selection] : [])];
  const blocked = pending || command.unknown || !data || remote.stale;
  useEffect(() => {
    reportPending(pending);
    return () => reportPending(false);
  }, [pending, reportPending]);
  useEffect(() => {
    if (!preview) return;
    const timer = window.setTimeout(() => expire(true), Math.max(0, Date.parse(preview.expires) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [preview]);

  function navigation(next: Page) {
    command.reset();
    show(undefined);
    expire(false);
    go(next);
    window.scrollTo(0, 0);
  }
  function list() { navigation('list'); remote.refresh(); }
  function exit() {
    if (pending) return;
    if (command.unknown) { command.acknowledgeUnknown(); list(); return; }
    if (page === 'list') back();
    else if (page === 'preview') navigation('compose');
    else list();
  }
  function begin(network: boolean) {
    command.run(path, { action: network ? 'NETWORK' : 'CLUB' }, ({ url }) => {
      remote.refresh();
      if (app.openTelegramLink && app.isVersionAtLeast?.('6.1')) app.openTelegramLink(url);
      else window.location.assign(url);
    });
  }
  function grant(person: Person, mode: string) {
    command.run(path, { action: 'GRANT', key, source: person.source, mode, version: channel?.access.version },
      () => remote.refresh());
  }
  function open(item: Channel, next: Page) {
    choose(item.key);
    pick('');
    compose('INVITE');
    edit('');
    navigation(next);
  }
  const connecting = page === 'connect' || (page === 'list' && selection);
  const unavailable = data && !channel && page !== 'list' && page !== 'connect';
  return <WorkPage title="Публикации в каналах" subtitle={name} back={exit} backDisabled={pending}>
    <div ref={surface} className="cp-flow">
      <RemoteState {...remote} />
      {unavailable && <section className="po-card ob-card">
        <h2>Канал недоступен</h2><p>Проверьте подключение и свои права.</p>
        <button className="ob-button" onClick={list}>К списку каналов</button>
      </section>}
      {data && page === 'list' && (!connecting || data.channels.length > 0) && <>
        {data.channels.length === 0 && <section className="po-card ob-card cp-empty">
          <Megaphone size={30} /><h2>{data.owner ? 'Первый анонс' : 'Нет доступных каналов'}</h2>
          <p>{data.owner ? 'Подключите канал, выберите вечеринку и проверьте пост перед отправкой.'
            : 'Для публикации нужно разрешение на конкретный канал.'}</p>
        </section>}
        {data.channels.map(item => <section className="po-card ob-card cp-stack" key={item.key}>
          <div><small>{channelLabel(item, targets)}</small><h2>{item.title}</h2></div>
          {data.published ? <button className="ob-button ob-primary" onClick={() => open(item, 'compose')}>
            <Plus size={18} /> Подготовить пост</button> : <p>Сначала откройте гостям доступ к клубу.</p>}
          <button className="ob-button cp-line" onClick={() => open(item, 'history')}>
            <Clock3 size={18} /> Журнал публикаций <ChevronRight size={16} /></button>
          {item.access.people && <button className="ob-button cp-line" onClick={() => open(item, 'permissions')}>
            <Users size={18} /> Кто публикует <ChevronRight size={16} /></button>}
          {data.owner && <button className="cp-link" onClick={() => open(item, 'disconnect')}>Отключить канал</button>}
        </section>)}
        {data.owner && !selection && <button className="ob-button" onClick={() => navigation('connect')}>Подключить канал</button>}
      </>}
      {data?.owner && connecting && <section className="po-card ob-card cp-stack">
        {selection?.title ? <>
          <small>{channelLabel(selection, targets)}</small><h2>{selection.title}</h2>
          <p>Проверьте название. Сотрудникам потребуется отдельное разрешение на публикацию.</p>
          <button className="ob-button ob-primary" disabled={blocked}
            onClick={() => command.run(path, { action: 'CONNECT', key: selection.key }, list)}>Подтвердить подключение</button>
        </> : <>
          <h2>Выбор канала</h2>
          <p>Добавьте бота Night Concierge в администраторы канала с правом публикации. Вам тоже нужно это право.</p>
          <p>В чате бота нажмите «Запустить», выберите канал и вернитесь сюда.</p>
          {selection ? <>
            <button className="ob-button ob-primary" onClick={remote.refresh}>Проверить выбор</button>
            <button className="ob-button" disabled={blocked} onClick={() => begin(selection.network)}>Вернуться в Telegram</button>
          </> : <>
            <button className="ob-button ob-primary" disabled={blocked} onClick={() => begin(false)}>Канал клуба <ArrowUpRight size={17} /></button>
            <button className="ob-button" disabled={blocked} onClick={() => begin(true)}>Канал сети <ArrowUpRight size={17} /></button>
            <small>Канал сети доступен владельцу во всех его клубах этой сети. Права сотрудников выдаются отдельно для каждого клуба.</small>
          </>}
        </>}
        {selection && <button className="cp-link" disabled={blocked}
          onClick={() => command.run(path, { action: 'CANCEL', key: selection.key }, list)}>Отменить подключение</button>}
      </section>}
      {channel && page === 'compose' && <section className="po-card ob-card cp-stack">
        <div><small>{channelLabel(channel, targets)}</small><h2>{channel.title}</h2></div>
        <label className="ob-field">Вечеринка
          <select aria-label="Вечеринка" value={night} onChange={e => pick(e.target.value)} disabled={blocked}>
            <option value="">Выберите вечеринку</option>
            {data?.items?.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
        {!data?.items?.length && <p>Нет доступных опубликованных вечеринок.</p>}
        <label className="ob-field">Вступление
          <select aria-label="Вступление" value={style} onChange={e => compose(e.target.value as keyof typeof styles)} disabled={blocked}>
            {Object.entries(styles).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select>
        </label>
        <label className="ob-field">
          <span className="cp-count">Текст анонса <small>{intro.length} / {maxIntro}</small></span>
          <textarea aria-label="Текст анонса" disabled={blocked} rows={4} maxLength={maxIntro}
            placeholder="Добавьте пару слов о вечеринке" value={intro}
            onChange={e => { edit(e.target.value); compose('CUSTOM'); command.reset(); }} />
        </label>
        <small>Без контактов, ссылок и служебных данных. Название, время начала, афишу и кнопку добавим автоматически.</small>
        <button className="ob-button ob-primary"
          disabled={blocked || (style === 'CUSTOM' && !intro.trim()) || !data?.items?.some(item => item.id === night)}
          onClick={() => command.run(path, {
            action: 'PREVIEW', key, night, style, ...(style === 'CUSTOM' ? { text: intro.trim() } : {}),
          }, value => {
            show(value); expire(false); go('preview'); window.scrollTo(0, 0);
          })}>Предпросмотр</button>
      </section>}
      {channel && page === 'preview' && preview && <section className="po-card ob-card cp-stack">
        <div><small>Предпросмотр · {channelLabel(channel, targets)}</small><h2>{preview.title}</h2></div>
        <div className="cp-message">
          {preview.photo && <img alt="Афиша вечеринки" src={preview.photo} />}
          <p>{preview.text}</p>
          <div>Открыть вечеринку <ArrowUpRight size={15} /></div>
        </div>
        <small>{expired ? 'Время проверки истекло. Вернитесь к подготовке поста.'
          : 'Проверьте канал, текст и афишу. Убедитесь, что в них нет личных и служебных данных.'}</small>
        <button className="ob-button ob-primary" disabled={blocked || expired || !data?.published}
          onClick={() => {
            if (Date.parse(preview.expires) <= Date.now()) { expire(true); return; }
            command.run(path, { action: 'CONFIRM', id: preview.id }, result => {
              acknowledge(result); go('result'); window.scrollTo(0, 0);
            });
          }}><Send size={17} /> Подтвердить публикацию</button>
        <button className="cp-link" disabled={blocked} onClick={() => navigation('compose')}>Изменить пост</button>
      </section>}
      {channel && page === 'permissions' && <section className="po-card ob-card cp-stack">
        <div><small>Кто публикует · {channelLabel(channel, targets)}</small><h2>{channel.title}</h2></div>
        <p>Разрешение действует только для этого канала и клуба «{name}».</p>
        {!channel.access.people?.length && <p>Нет доступных назначений для выдачи прав.</p>}
        {channel.access.people?.map(person => <div className="cp-person" key={person.source}>
          <strong>{person.name}</strong><small>{roles[person.role]}</small>
          {person.granted && <span>{person.delegation ? 'Публикует и выдаёт права менеджерам' : 'Может публиковать'}</span>}
          {person.canGrant && !person.granted && <button className="ob-button" disabled={blocked}
            onClick={() => grant(person, 'POST')}>Разрешить публикацию</button>}
          {person.canGrant && person.role === 'CLUB_MANAGER' && person.granted &&
            <button className="ob-button" disabled={blocked} onClick={() => grant(person, person.delegation ? 'POST' : 'DELEGATE')}>
              {person.delegation ? 'Отозвать делегирование' : 'Разрешить делегирование'}</button>}
          {person.granted && <button className="cp-link" disabled={blocked} onClick={() => grant(person, 'OFF')}>Отозвать право публикации</button>}
        </div>)}
      </section>}
      {channel && page === 'history' && <section className="po-card ob-card cp-stack">
        <div><small>Журнал · {channelLabel(channel, targets)}</small><h2>{channel.title}</h2></div>
        {!!channel.history.length && <small>Время клуба, если не указано иное.</small>}
        {!channel.history.length && <p>Здесь появятся подтверждённые отправки.</p>}
        {channel.history.map(item => <Delivery key={item.id} receipt={item} />)}
        <button className="ob-button" onClick={remote.refresh}>Обновить журнал</button>
      </section>}
      {channel && page === 'result' && receipt && <section className="po-card ob-card cp-stack">
        <small>{channelLabel(channel, targets)}</small><h2>{channel.title}</h2><Delivery receipt={receipt} />
        <button className="ob-button" onClick={() => { go('history'); remote.refresh(); }}>Журнал публикаций</button>
      </section>}
      {channel && page === 'disconnect' && <section className="po-card ob-card cp-stack">
        <small>{channelLabel(channel, targets)}</small><h2>Отключить «{channel.title}»?</h2>
        <p>{channel.network ? 'Публикации остановятся во всех клубах сети.' : 'Публикации этого клуба остановятся.'} Права сотрудников перестанут действовать. Уже отправленные посты останутся в канале.</p>
        <button className="ob-button" disabled={blocked} onClick={() => command.run(path, { action: 'CLOSE', key }, list)}>Отключить канал</button>
        <button className="cp-link" disabled={blocked} onClick={exit}>Отмена</button>
      </section>}
      {command.unknown ? <div className="po-notice" role="alert"><p>Ответ не получен. Проверьте состояние и журнал публикаций.</p>
        <button className="ob-button" onClick={exit}>Проверить состояние</button></div>
        : command.error instanceof OnboardingError && command.error.code === 'channel_unavailable'
          ? <p role="alert">Проверьте права бота и владельца в Telegram. Если название или адрес канала изменились, подключите его заново.</p>
          : page === 'compose' && command.error instanceof OnboardingError && command.error.code === 'validation_error'
            ? <p role="alert">Проверьте текст и название вечеринки. Уберите контакты, ссылки и служебные данные или сократите анонс.</p>
          : command.error instanceof OnboardingError && command.error.code === 'version_conflict'
            ? <div className="po-notice" role="alert"><p>Данные изменились или пост уже отправляли. Обновите список и проверьте журнал.</p>
              <button className="ob-button" onClick={list}>Обновить список</button></div>
            : <CommandState command={{ ...command, success: false }} refresh={list} />}
    </div>
  </WorkPage>;
}
