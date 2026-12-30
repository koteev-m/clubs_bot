import { useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { CheckCircle2, ChevronRight, RefreshCw } from 'lucide-react';
import {
  Audience,
  checkPolicies,
  CommunityHeading,
  GroupName,
  Previous,
  reason,
  Sample,
  useCommunity,
  type CommunityApi,
  type Earlier,
  type Place,
  type Policy,
  type RuleSource,
} from './community';

type Candidate = { selection: string; group?: Place; reason?: string };
type View = {
  revision: number;
  club: string;
  active?: Place;
  reason?: string;
  policies: Policy[];
  sources: RuleSource[];
  options: Candidate[];
  previous: Earlier[];
};
type Props = {
  request: CommunityApi;
  url: string;
  close: () => void;
  tracking?: {
    reportPending: (flag: boolean) => void;
    reportDirty: (flag: boolean) => void;
    canLeave: () => boolean;
    inner?: MutableRefObject<(() => boolean) | undefined>;
  };
};

const policySummary = (p: Policy) =>
  p.days +
  (p.renew
    ? ' дн. с начала дня показа · продление по согласию'
    : ' дн. от получения достижения · без продления');

function PolicyEditor({
  source,
  policy,
  change,
}: {
  source: RuleSource;
  policy?: Policy;
  change: (rule?: Policy) => void;
}) {
  return (
    <div className="sp-box ct-policy">
      <label className="sp-check">
        <input
          type="checkbox"
          checked={!!policy}
          onChange={(event) =>
            change(
              event.target.checked
                ? { source: source.source, title: source.achievement, days: source.days ?? 7, renew: false }
                : undefined,
            )
          }
        />
        <span>
          <strong>{source.achievement}</strong>
          <small>{source.condition}</small>
        </span>
      </label>
      {policy && (
        <>
          <label>
            Подпись в чате
            <input value={policy.title} onChange={(e) => change({ ...policy, title: e.target.value })} />
            <small>{policy.title.length} из 16 символов · без эмодзи</small>
          </label>
          <label>
            Срок в днях
            <input
              value={policy.days || ''}
              inputMode="numeric"
              type="text"
              onChange={(e) => {
                if (/^\d{0,3}$/.test(e.target.value)) change({ ...policy, days: Number(e.target.value) });
              }}
            />
          </label>
          <label className="sp-check">
            <input
              type="checkbox"
              checked={policy.renew}
              onChange={(e) => change({ ...policy, renew: e.target.checked })}
            />
            Разрешить продление с согласия гостя
          </label>
          <small>{policySummary(policy)}. Не дольше срока самого достижения.</small>
        </>
      )}
    </div>
  );
}

export function CommunityEditor({ request, url, close, tracking }: Props) {
  const { value, load, blocked, message, busy, saving } = useCommunity<View>(request, url);
  const [draft, edit] = useState<{ selection: string; stamp: string; revision: number; rules: Policy[] }>();
  const [page, go] = useState<'main' | 'list' | 'rules' | 'preview' | 'off'>('main');
  const [confirmed, confirm] = useState(false);
  const [closing, disconnect] = useState<number>();
  const [notice, info] = useState('');
  const box = useRef<HTMLElement>(null);
  const match = value?.options.find(
    (o) => o.selection === draft?.selection && o.group?.stamp === draft?.stamp,
  );
  const candidate =
    match?.group && draft?.revision === value?.revision && !match.reason ? match.group : undefined;
  const checking = page === 'rules' || page === 'preview';
  const current = checking && !!draft && !!candidate;
  const dirty = !!draft;
  const reportPending = tracking?.reportPending;
  const reportDirty = tracking?.reportDirty;
  const inner = tracking?.inner;
  const problem = checkPolicies(draft?.rules ?? []);
  function home() {
    go('main');
    edit(undefined);
    confirm(false);
    disconnect(undefined);
  }
  function back() {
    if (saving.current) return true;
    info('');
    if (page === 'preview') {
      go('rules');
      confirm(false);
    } else if (page === 'rules') {
      if (draft && tracking && !tracking.canLeave()) return true;
      go('list');
      edit(undefined);
    } else if (page !== 'main') home();
    else close();
    return true;
  }
  useLayoutEffect(() => {
    if (!inner) return;
    inner.current = back;
    return () => {
      inner.current = undefined;
    };
  });
  useLayoutEffect(() => {
    reportDirty?.(dirty);
    return () => reportDirty?.(false);
  }, [dirty, reportDirty]);
  useLayoutEffect(() => {
    reportPending?.(busy);
    return () => reportPending?.(false);
  }, [busy, reportPending]);
  useLayoutEffect(() => {
    let frame = 0;
    const reveal = () => {
      const field = document.activeElement;
      if (!(field instanceof HTMLInputElement) || !box.current?.contains(field)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => field.scrollIntoView?.({ block: 'center' }));
    };
    window.visualViewport?.addEventListener('resize', reveal);
    window.addEventListener('resize', reveal);
    return () => {
      window.visualViewport?.removeEventListener('resize', reveal);
      window.removeEventListener('resize', reveal);
      cancelAnimationFrame(frame);
    };
  }, []);
  useLayoutEffect(() => {
    box.current?.closest('main')?.scrollTo?.(0, 0);
    box.current?.scrollIntoView?.({ block: 'start' });
  }, [page, message]);
  useLayoutEffect(() => {
    if ((checking && !current) || (page === 'off' && closing !== value?.revision)) {
      home();
      info('Данные подключения изменились. Выберите группу ещё раз.');
    }
  }, [checking, current, closing, page, value?.revision]);

  async function commit() {
    if (!value || busy || (page === 'off' && closing !== value.revision)) return;
    const revision = value.revision;
    const data =
      page === 'off'
        ? { action: 'disconnect', revision }
        : confirmed && candidate && draft && !problem
          ? {
              action: 'connect',
              revision,
              selection: draft.selection,
              audience: candidate.stamp,
              guestGroup: true,
              policies: draft.rules,
            }
          : null;
    if (!data) return;
    const response = await load(data);
    info(
      response
        ? response.active
          ? 'Подключение сохранено. Показ доступен только по согласию гостя.'
          : 'Группа отключена. Паспорт и награды сохранены.'
        : '',
    );
    home();
  }

  const replaceFirst = value?.reason === 'staff';
  const savedRules = value?.active && value.policies.map((p) => (
    <div key={p.source} className="sp-level">
      <b>{p.title}</b>
      <small>{value.sources.find((s) => s.source === p.source)?.condition}</small>
      <small>{policySummary(p)}</small>
    </div>
  ));
  return (
    <section className="sp ct-owner" ref={box} aria-label="Сообщество клуба">
      <CommunityHeading
        back={back}
        caption={
          page === 'main'
            ? 'Сообщество клуба'
            : page === 'list'
              ? 'Выберите группу'
              : page === 'rules'
                ? 'Титулы клуба'
                : page === 'preview'
                  ? 'Перед подключением'
                  : 'Отключить группу?'
        }
        club={value?.club}
      />
      {message && (
        <p role="alert" className="ct-warning">
          {message}
        </p>
      )}
      {notice && !message && (
        <p role="status" className="sp-hint">
          {notice}
        </p>
      )}
      {busy && <p role="status">Проверяем данные…</p>}
      <fieldset disabled={busy}>
        {value && page === 'main' && (
          <>
            <div className="sp-box sp-live">
              {value.active ? (
                <>
                  <div className="sp-kicker">{value.reason ? 'Требует проверки' : 'Подключено'}</div>
                  <GroupName group={value.active} />
                  {value.reason && <p className="ct-warning">{reason(value.reason)}</p>}
                  {!replaceFirst && savedRules}
                </>
              ) : (
                <>
                  <h3>Паспорт без группы</h3>
                  <p>Гости получают достижения и собирают афиши. Включать публичные титулы необязательно.</p>
                </>
              )}
              <button
                className="gc-primary"
                onClick={() => {
                  info('');
                  go('list');
                }}
              >
                {value.active ? 'Изменить подключение' : 'Выбрать гостевую группу'}
              </button>
              {replaceFirst && savedRules}
            </div>
            <Previous list={value.previous} owner />
            <p>
              Одна группа на клуб. Титул не даёт доступа, выплат или призов. Его видимость выбирает сам гость.
            </p>
            {value.active && (
              <button
                className="gc-secondary"
                onClick={() => {
                  info('');
                  disconnect(value.revision);
                  go('off');
                }}
              >
                Отключить группу
              </button>
            )}
          </>
        )}
        {value && page === 'list' && (
          <>
            <p>
              Выберите группу, которую вы указали боту из личного чата. Ссылка или название не подтверждают
              доступ.
            </p>
            {!value.options.length && (
              <p className="sp-hint">
                Нет проверенных вариантов. Выберите действующую группу гостей через бота и обновите проверку.
              </p>
            )}
            {value.options.map((o) =>
              o.group && !o.reason ? (
                <button
                  type="button"
                  key={o.selection}
                  className="ct-group-button sp-box"
                  onClick={() => {
                    edit({
                      selection: o.selection,
                      stamp: o.group!.stamp,
                      revision: value.revision,
                      rules: value.policies,
                    });
                    go('rules');
                    confirm(false);
                  }}
                >
                  <GroupName group={o.group} />
                  <ChevronRight size={18} />
                </button>
              ) : (
                <div className="sp-box" key={o.selection}>
                  {o.group && <GroupName group={o.group} />}
                  <p>{reason(o.reason ?? 'unknown')}</p>
                </div>
              ),
            )}
          </>
        )}
        {value && (page === 'list' || page === 'main') && (
          <details className="sp-box" open={page === 'list'}>
            <summary>Какие права нужны</summary>
            <p>
              Владелец клуба должен владеть группой или управлять в ней тегами. Боту нужен статус
              администратора с правом управления тегами. Самостоятельное изменение подписей участниками должно
              быть выключено.
            </p>
            <p>
              Бот-администратор может получать сообщения участников. Для титулов переписка не используется и
              не сохраняется.
            </p>
          </details>
        )}
        {!blocked && (!value || page === 'main' || page === 'list') && (
          <button
            className="gc-secondary"
            onClick={() => {
              info('');
              void load();
            }}
          >
            <RefreshCw size={17} />
            Проверить связь и права
          </button>
        )}
        {value && page === 'off' && closing === value.revision && value.active && (
          <>
            <GroupName group={value.active} />
            <p>
              Показ будет отозван у всех гостей клуба. Снятие подписей проверим отдельно. Награды останутся.
              Для возврата понадобится новое согласие каждого гостя.
            </p>
            <button className="gc-primary" onClick={() => void commit()}>
              Отозвать показ и отключить
            </button>
            <button className="gc-secondary" onClick={back}>
              Отменить
            </button>
          </>
        )}
        {value && candidate && draft && page === 'rules' && (
          <>
            <GroupName group={candidate} />
            <p>
              Выберите достижения за подтверждённые личные входы. Несколько гостей могут носить один титул.
            </p>
            {!value.sources.length && (
              <p className="sp-hint">Сначала запустите задание с личным входом и наградой «Титул».</p>
            )}
            {value.sources.map((s) => (
              <PolicyEditor
                key={s.source}
                source={s}
                policy={draft.rules.find((r) => r.source === s.source)}
                change={(rule) =>
                  edit({
                    ...draft,
                    rules: [...draft.rules.filter((r) => r.source !== s.source), ...(rule ? [rule] : [])],
                  })
                }
              />
            ))}
            {problem && (
              <p className="ct-warning" role="status">
                {problem}
              </p>
            )}
            <button className="gc-primary" disabled={!!problem} onClick={() => go('preview')}>
              Предпросмотр
            </button>
          </>
        )}
        {value && candidate && draft && page === 'preview' && (
          <>
            <GroupName group={candidate} />
            {draft.rules.map((p) => (
              <article className="sp-box" key={p.source}>
                <Sample name="Гость" title={p.title} />
                <p>{value.sources.find((s) => s.source === p.source)?.condition}</p>
                <small>{policySummary(p)}. До окончания срока достижения.</small>
              </article>
            ))}
            <Audience group={candidate} />
            {value.active && (
              <p className="ct-warning">
                Прежние согласия будут отозваны. Даже для той же группы гостям предстоит подтвердить показ
                заново. Не снятые подписи останутся на проверке.
              </p>
            )}
            <p>
              Бот-администратор может получать сообщения участников. Переписка для титулов не сохраняется.
            </p>
            <label className="sp-check">
              <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
              Это гостевая группа клуба «{value.club}». Сотрудники не используют её как служебный чат.
            </label>
            <button
              type="button"
              className="gc-primary"
              disabled={!confirmed || !!problem}
              onClick={() => void commit()}
            >
              <CheckCircle2 size={18} />
              {value.active ? 'Заменить подключение' : 'Подключить группу'}
            </button>
            <button className="gc-secondary" onClick={back}>
              Вернуться к условиям
            </button>
          </>
        )}
      </fieldset>
    </section>
  );
}
