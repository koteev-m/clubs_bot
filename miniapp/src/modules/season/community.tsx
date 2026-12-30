import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, MessageCircle } from 'lucide-react';
import { errorStatus, type guestApi } from '../guest-cabinet/guest-api';
import './community.css';

export type CommunityApi = ReturnType<typeof guestApi>;
export type Place = {
  name: string;
  mark: string;
  address?: string;
  discussion: boolean;
  channel?: string;
  stamp: string;
};
export type Earlier = { group: Place; pending: number };
export type RuleSource = { source: string; achievement: string; condition: string; days?: number };
export type Policy = { source: string; title: string; days: number; renew: boolean };

export const warning =
  'Титул могут увидеть и в комментариях канала, в том числе люди, которые не вступали в группу. В других чатах ваш профиль не изменится';

const reasons: Record<string, string> = {
  policy:
    'Не удалось проверить разрешения группы. Проверьте права на изменение подписей и закрепление сообщений.',
  self: 'Участники могут сами менять подписи. Для официальных титулов запретите это в настройках Telegram.',
  bot: 'Боту нужно право администратора «Управление тегами». Попросите владельца группы проверить его.',
  botAbsent: 'Бот перестал быть администратором. Проверьте подпись у администратора группы.',
  owner: 'Подключение требует подтверждения владельца клуба с правом управлять тегами в группе.',
  updates: 'Бот не получает обновления об участниках. Показ приостановлен до восстановления связи.',
  type: 'Подходит только гостевая группа. Канал и личный чат подключить нельзя.',
  channel: 'Связь группы с каналом не подтверждена. Проверьте раздел обсуждений канала.',
  audience: 'Группа или её аудитория изменилась. Для показа нужно новое подключение и новое согласие.',
  taken: 'Эта группа уже подключена в другом клубе. Выберите другую.',
  purpose: 'Не подтверждено, что группа предназначена для гостей. Уточните её назначение.',
  staff: 'Служебная группа или канал не подходят для титулов. Выберите гостевую группу.',
  left: 'Аккаунт не состоит в этой группе.',
  role: 'Титулы доступны обычным участникам. Для администраторов и участников с особыми ограничениями показ выключен.',
  expired: 'Срок истёк. Проверьте доступные варианты.',
  pending: 'Изменение ещё не подтверждено. Проверьте состояние позже.',
  missing: 'Подпись изменилась. Нужна повторная проверка.',
  previous: 'Есть незавершённое снятие в этой группе. Проверьте его до нового показа.',
  foreign:
    'В группе уже есть другая подпись или её автор неизвестен. Мы не будем её менять. Уточните её у администратора группы.',
  unknown: 'Не удалось получить подтверждение Telegram. Проверьте подпись в группе и обновите состояние.',
};
export const reason = (code: string) => reasons[code] || reasons.unknown;

export function placeName(place: Place) {
  return place.name + ' · ' + (place.address || 'группа ' + place.mark);
}

export function GroupName({ group }: { group: Place }) {
  return (
    <div className="ct-place">
      <MessageCircle aria-hidden size={19} />
      <div>
        <strong>{group.name}</strong>
        <small>
          {group.address || 'Группа ' + group.mark}
          {group.discussion ? ' · обсуждения «' + group.channel + '»' : ' · гостевая группа'}
        </small>
      </div>
    </div>
  );
}

export function Audience({ group }: { group: Place }) {
  return group.discussion ? (
    <p className="ct-warning">
      <AlertTriangle aria-hidden size={19} />
      <span>{warning}</span>
    </p>
  ) : (
    <p className="ct-note">
      Подпись увидят в этой группе, во всех её темах. Профиль и другие чаты не изменятся.
    </p>
  );
}

export function Sample({ name, title }: { name: string; title: string }) {
  return (
    <div className="ct-sample">
      <small>Пример сообщения · без отправки</small>
      <div>
        <div className="ct-author">
          <strong>{name}</strong>
          <span>{title}</span>
        </div>
        <p>До встречи в пятницу!</p>
      </div>
    </div>
  );
}

export function Previous({ list, owner = false }: { list: Earlier[]; owner?: boolean }) {
  if (!list.length) return null;
  return (
    <section className="sp-box">
      <h3>Прежние подключения</h3>
      {list.map(({ group, pending }, i) => (
        <div key={group.stamp + i}>
          <GroupName group={group} />
          {owner && <small>Не подтверждено снятий · {pending}</small>}
        </div>
      ))}
      <p>
        Согласие отозвано. Подпись может оставаться в прежней группе. Проверьте её там. Если она осталась,
        обратитесь к администратору группы.
      </p>
    </section>
  );
}

export function CommunityHeading({
  back,
  caption,
  club,
  guest,
}: {
  back: () => void;
  caption: string;
  club?: string;
  guest?: boolean;
}) {
  return (
    <>
      <div className="sp-row">
        <button className="gc-back" type="button" onClick={back}>
          <ArrowLeft size={17} /> Назад
        </button>
        <div className="sp-kicker">{club}</div>
      </div>
      <h1 className={guest ? 'ct-guest-heading' : 'ct-owner-heading'}>{caption}</h1>
      <small className="ct-lab">Локальная проверка · Telegram имитируется</small>
    </>
  );
}

export function useCommunity<T>(request: CommunityApi, url: string) {
  const [value, update] = useState<T>();
  const [message, say] = useState('');
  const [busy, wait] = useState(false);
  const [blocked, deny] = useState(false);
  const operation = useRef<AbortController>();
  const saving = useRef(false);
  const load = useCallback(
    async (body?: { action: string; [property: string]: unknown }) => {
      if (saving.current || document.hidden) return;
      operation.current?.abort();
      const current = new AbortController();
      operation.current = current;
      const { signal } = current;
      saving.current = !!body;
      wait(true);
      say('');
      try {
        const response = await request<T>(
          url,
          body ? { method: 'POST', data: { ...body, requestId: crypto.randomUUID() }, signal } : { signal },
        );
        if (!signal.aborted) {
          update(response);
          deny(false);
        }
        return signal.aborted ? undefined : response;
      } catch (e) {
        if (signal.aborted) return;
        const status = errorStatus(e);
        if (status && [401, 403, 404].includes(status)) {
          update(undefined);
          deny(true);
          say('Доступ к этому разделу закрыт. Вернитесь в кабинет.');
        } else if (status === 409) {
          update(undefined);
          say('Условия изменились. Проверьте их снова, прежде чем подтверждать выбор.');
        } else {
          say(
            body?.action === 'hide'
              ? 'Отзыв согласия не подтверждён сервером. Проверьте состояние и при необходимости повторите отзыв.'
              : body
                ? 'Не получили подтверждения. Проверьте текущее состояние перед новым действием.'
                : 'Не удалось проверить состояние. Последние сведения могут быть неактуальны.',
          );
        }
      } finally {
        if (!signal.aborted) {
          saving.current = false;
          wait(false);
        }
      }
    },
    [request, url],
  );
  useLayoutEffect(() => {
    update(undefined);
    deny(false);
    void load();
    const foreground = () => {
      if (!document.hidden && !saving.current) void load();
    };
    document.addEventListener('visibilitychange', foreground);
    return () => {
      operation.current?.abort();
      saving.current = false;
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [load]);
  return { value, load, busy, blocked, message, saving };
}

export function checkPolicies(policies: Policy[]) {
  if (!policies.length) return 'Выберите хотя бы одно заработанное достижение.';
  if (policies.length > 32) return 'Можно выбрать до 32 достижений.';
  for (const p of policies) {
    if (
      p.title !== p.title.trim() ||
      p.title.length > 16 ||
      !/^[\p{L}\p{Nd} .’'–-]+$/u.test(p.title) ||
      !/\p{L}/u.test(p.title)
    )
      return 'Укажите название до 16 символов без эмодзи, с буквами и без пробелов по краям.';
    if (!Number.isInteger(p.days) || p.days < 1 || p.days > 366) return 'Укажите срок от 1 до 366 дней.';
  }
  if (new Set(policies.map((p) => p.title.toLowerCase())).size !== policies.length)
    return 'Названия публичных титулов должны различаться.';
  return '';
}
