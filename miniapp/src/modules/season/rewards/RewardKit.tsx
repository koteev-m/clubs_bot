import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type MutableRefObject } from 'react';
import { ArrowLeft, CheckCircle2, ChevronRight, Gift, RefreshCw, type LucideIcon } from 'lucide-react';
import { dateLabel, moment } from '../season';
import { loadShowcaseImage } from '../../guest-cabinet/guest-api';
import {
  abbreviate,
  confirmedResult,
  isGift,
  guarantee,
  hours,
  kinds,
  ruleText,
  type Item,
  type Offer,
  type Right,
} from './model';
import type { Channel } from './useRewards';
import '../season.css';
import './rewards.css';

export function rewardTop() {
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>('.rw');
    el?.closest('main')?.scrollTo?.(0, 0);
    window.scrollTo(0, 0);
  });
}
export function useRewardBack(
  inner: MutableRefObject<(() => boolean | void) | undefined> | undefined,
  back: () => void,
) {
  useLayoutEffect(() => {
    if (!inner) return;
    const handle = () => {
      back();
      return true;
    };
    inner.current = handle;
    return () => {
      if (inner.current === handle) inner.current = undefined;
    };
  });
}

export function Top({
  back,
  label,
  title,
  club,
  reload,
  busy,
}: {
  back: () => void;
  label: string;
  title: string;
  club?: string;
  reload?: () => void;
  busy?: boolean;
}) {
  const head = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const host = head.current?.closest<HTMLElement>('.client-cabinet');
    if (!host) return;
    const viewport = window.visualViewport;
    let frame = 0;
    function fit() {
      if (!host) return;
      const height = Math.min(window.innerHeight, viewport?.height || window.innerHeight);
      host.style.setProperty('--rw-height', height + 'px');
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const field = document.activeElement;
        if (
          field instanceof HTMLElement &&
          host.contains(field) &&
          field.matches('.rw input, .rw textarea, .rw select')
        ) {
          field.scrollIntoView({ block: 'center', inline: 'nearest' });
        }
      });
    }
    fit();
    window.addEventListener('resize', fit);
    viewport?.addEventListener('resize', fit);
    return () => {
      window.removeEventListener('resize', fit);
      viewport?.removeEventListener('resize', fit);
      cancelAnimationFrame(frame);
      host.style.removeProperty('--rw-height');
    };
  }, []);
  return (
    <header ref={head} className="rw-top">
      <div className="sp-row">
        <button className="gc-back" type="button" onClick={back} disabled={busy}>
          <ArrowLeft size={17} />
          {label}
        </button>
        {reload && (
          <button
            type="button"
            className="gc-back rw-refresh"
            disabled={busy}
            onClick={reload}
            aria-label="Обновить награды"
          >
            <RefreshCw size={18} />
          </button>
        )}
      </div>
      {club && <p className="sp-kicker">{club}</p>}
      <h2>{title}</h2>
    </header>
  );
}

export function Row({
  title,
  detail,
  onClick,
  icon: Icon = Gift,
  tone = 'dawn',
  disabled = false,
}: {
  title: string;
  detail?: ReactNode;
  onClick: () => void;
  icon?: LucideIcon;
  tone?: string;
  disabled?: boolean;
}) {
  return (
    <button type="button" className="sp-award" onClick={onClick} disabled={disabled}>
      <span data-design={tone}>
        <Icon aria-hidden size={21} />
      </span>
      <div>
        <strong>{title}</strong>
        {detail && <small>{detail}</small>}
      </div>
      <ChevronRight size={17} aria-hidden />
    </button>
  );
}

export function Alert({ note }: { note: string }) {
  const field = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (note) field.current?.scrollIntoView?.({ block: 'nearest' });
  }, [note]);
  return note ? (
    <p className="rw-alert" ref={field} role="status">
      {note}
    </p>
  ) : null;
}
export function Waiting({ store }: { store: Pick<Channel<never>, 'message' | 'read'> }) {
  return (
    <article className="sp-box">
      <p role="status">{store.message || 'Сверяем награды клуба…'}</p>
      {store.message && (
        <button type="button" className="gc-secondary" onClick={() => void store.read()}>
          Проверить результат
        </button>
      )}
    </article>
  );
}
export function Receipt({ right, zone, kind }: { right: Right; zone: string; kind?: Item['kind'] }) {
  return (
    <div className="rw-receipt">
      <CheckCircle2 size={28} aria-hidden />
      <div>
        <b>
          {confirmedResult(kind)} · {right.delivered && moment(right.delivered, zone)}
        </b>
        <small>Квитанция № {right.receipt && abbreviate(right.receipt)}</small>
      </div>
    </div>
  );
}

export type Artwork = { credential: string; clubId: string };
function PublicArt({ image, access }: { image: string; access: Artwork }) {
  const { credential, clubId } = access;
  const [src, set] = useState<{ url: string; credential: string }>();
  useEffect(() => {
    // An editor of rewards may not edit the showcase. Both previews must
    // use the published club image, never a working copy of an upload.
    const c = new AbortController();
    // Mini App image policy permits data: for local renditions, not blob: URLs.
    const reader = new FileReader();
    set(undefined);
    reader.onload = () => {
      const url = reader.result;
      if (!c.signal.aborted && typeof url === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(url)) {
        set({ url, credential });
      }
    };
    const path = '/api/guest-cabinet/clubs/' + clubId + '/showcase/0/' + image + '/preview';
    void loadShowcaseImage({ credential, clubId, scopeId: '0' }, path, c.signal)
      .then((file) => {
        if (!c.signal.aborted && file.size > 0 && file.size <= 4 * 1024 * 1024) reader.readAsDataURL(file);
      })
      .catch(() => {
        if (!c.signal.aborted) set(undefined);
      });
    return () => {
      c.abort();
      if (reader.readyState === FileReader.LOADING) reader.abort();
    };
  }, [image, credential, clubId]);
  return src?.credential === credential ? (
    <img alt="" className="rw-art" src={src.url} onError={() => set(undefined)} />
  ) : (
    <span className="rw-emblem">
      <Gift size={30} />
    </span>
  );
}

export function Cover({
  offer,
  access,
  tag,
  compact = false,
  children,
}: {
  compact?: boolean;
  offer: Offer;
  access: Artwork;
  tag: string;
  children?: ReactNode;
}) {
  const { terms } = offer;
  return (
    <article className="rw-cover" data-accent={terms.items[0]?.kind}>
      <div className="rw-cover-head">
        <div>
          <div className="rw-tag">{tag}</div>
          <h3>{terms.name}</h3>
        </div>
        {terms.image ? (
          <PublicArt key={access.clubId + '/' + terms.image} image={terms.image} access={access} />
        ) : (
          <span className="rw-emblem">
            <Gift size={30} />
          </span>
        )}
      </div>
      {!compact && terms.description && <p>{terms.description}</p>}
      {children}
    </article>
  );
}

export function Conditions({ offer, expanded = false }: { offer: Offer; expanded?: boolean }) {
  const { terms: t, goal } = offer;
  return (
    <details className="sp-box rw-conditions" open={expanded}>
      <summary>Как заслужить и где получить</summary>
      <div className="rw-flow">
        {goal && (
          <>
            <b>
              {goal.name} · ступень {t.step}
            </b>
            <p>
              {ruleText(goal, t.step)}.{' '}
              {goal.repeat ? 'Повторяется · прав на гостя до ' + t.perGuest + '.' : 'Один раз.'}
            </p>
            <small>Только личный вход. Рабочие ночи по часам клуба.</small>
            <p>{goal.dates.map(dateLabel).join(' · ')}</p>
          </>
        )}
        {!expanded && <p>{guarantee(t)}</p>}
        {t.guarantee !== null && (
          <small>
            При точном совпадении времени учитываем внутренний порядок участников, затем циклов. Поздняя
            запись о визите не отнимает уже закреплённую награду. Гарантия действует до конца срока права.
          </small>
        )}
        <div className="rw-divider">
          <strong>{t.place}</strong>
          <small>{hours(t)}</small>
          <p>{t.instructions}</p>
        </div>
        <small>
          Право действует {t.days} дн. с момента выполнения по времени клуба. Резерв на {t.reserveMinutes}{' '}
          мин., максимум до конца срока права.
        </small>
        {t.items.some((i) => i.kind === 'invitation') && (
          <small>Приглашение не заменяет оформление входа и не даёт отметки о визите.</small>
        )}
      </div>
    </details>
  );
}

export function Availability({
  offer,
  index,
  held = false,
}: {
  offer: Offer;
  index: number;
  held?: boolean;
}) {
  const item = offer.terms.items[index];
  const line = offer.lines?.[index];
  if (item.quantity === null) return <small>{kinds[item.kind]} · без лимита</small>;
  return (
    <small>
      {held
        ? isGift(item.kind)
          ? 'Подарок закреплён за вами'
          : 'Место закреплено за вами'
        : offer.terms.guarantee !== null
          ? (offer.left === 0 ? 'Первоначальный тираж ' : 'По гарантии · тираж ') + item.quantity
          : 'Первоначальный тираж ' + item.quantity}
      {line && !held && offer.terms.guarantee == null && (
        <>
          {' '}
          · свободно {line.free} · сейчас в резерве {line.reserved}
        </>
      )}
    </small>
  );
}
