import { useEffect, useRef, useState } from 'react';
import { Download, Send } from 'lucide-react';
import { useTelegram } from '../../app/providers/TelegramProvider';
import { errorCode, type guestApi } from '../guest-cabinet/guest-api';
import { moment, prizes, type Award } from './season';
import { printArt } from './seasonArt';

type ShareApi = {
  isVersionAtLeast?: (v: string) => boolean;
  shareMessage?: (id: string, done: (ok: boolean) => void) => void;
};
type Receipt = { design?: string; caption?: string; id: string; expires: string; now: string };
export function chooseChat(api: ShareApi, receipt: Receipt, elapsed: number, finish: (message: string) => void) {
  if (!api.shareMessage || !api.isVersionAtLeast?.('8.0')) {
    finish('Обновите Telegram или сохраните картинку.');
    return () => {};
  }
  const ttl = Date.parse(receipt.expires) - Date.parse(receipt.now) - elapsed;
  if (!receipt.id || !Number.isFinite(ttl) || ttl <= 0) {
    finish('Время выбора истекло. Подготовьте карточку ещё раз.');
    return () => {};
  }
  let open = true;
  const done = (message: string) => {
    if (open) {
      open = false;
      window.clearTimeout(timer);
      finish(message);
    }
  };
  const timer = window.setTimeout(
    () => done('Ответ Telegram не получен. Проверьте выбранный чат перед повтором.'),
    Math.min(60000, ttl),
  );
  try {
    api.shareMessage(receipt.id, (ok) =>
      done(ok === true ? 'Telegram подтвердил отправку.' : 'Отправка отменена или не подтверждена.'),
    );
  } catch {
    done('Telegram не подтвердил результат. Проверьте чат перед повтором.');
  }
  return () => {
    open = false;
    window.clearTimeout(timer);
  };
}

export function SeasonCard({
  award,
  request,
  url,
  sharing,
  back,
  backLabel,
  expired,
}: {
  award: Award;
  request: ReturnType<typeof guestApi>;
  url: string;
  sharing: boolean;
  expired: boolean;
  back: () => void;
  backLabel: string;
}) {
  const api = useTelegram() as ShareApi;
  const canSend = sharing && api.shareMessage && api.isVersionAtLeast?.('8.0') && !expired;
  const [note, say] = useState('');
  const [pending, setPending] = useState(false);
  const message = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (note && !pending) message.current?.scrollIntoView({ block: 'center' });
  }, [note, pending]);
  const image = useRef<HTMLImageElement>(null);
  const stop = useRef<() => void>();
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      stop.current?.();
    };
  }, []);
  function save() {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!image.current?.naturalWidth || !context) {
      say('Изображение пока не загружено.');
      return;
    }
    canvas.width = 1080;
    canvas.height = 1275;
    context.drawImage(image.current, 0, 0, 1080, 1275);
    const link = document.createElement('a');
    link.href = canvas.toDataURL('image/png');
    link.download = 'night-concierge.png';
    link.click();
  }
  async function send() {
    if (pending || !canSend) return;
    const started = performance.now();
    setPending(true);
    say('Подготовка карточки…');
    try {
      const receipt = await request<Receipt>(url + '/share', { method: 'POST', data: { key: award.key } });
      if (!active.current) return;
      if (receipt.design !== award.design || receipt.caption !== award.caption) {
        say('Оформление изменилось. Откройте паспорт заново и проверьте карточку.');
        setPending(false);
        return;
      }
      stop.current = chooseChat(api, receipt, performance.now() - started, (message) => {
        say(message);
        setPending(false);
      });
    } catch (e) {
      if (!active.current) return;
      say(
        errorCode(e) === 'share_expired'
          ? 'Время выбора истекло. Попробуйте ещё раз.'
          : 'Не удалось подготовить карточку. Откройте паспорт заново.',
      );
      setPending(false);
    }
  }
  return (
    <div className="sp sp-card">
      <button className="gc-back" onClick={back}>
        ‹ {backLabel}
      </button>
      <div className="sp-kicker">{prizes[award.reward]} · Предпросмотр</div>
      <h2>{award.label}</h2>
      <img
        ref={image}
        className="sp-art"
        alt="Коллекционная карточка Night Concierge"
        src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(printArt(award))}
      />
      <small>
        {expired
          ? 'Срок закончился · карточка в архиве'
          : award.expires
            ? 'Действует до ' + moment(award.expires, award.zone)
            : 'В вашей коллекции'}
      </small>
      <p>
        Получатель может переслать карточку. В Telegram виден отправитель. Карточка не даёт права на вход или
        подарок.
      </p>
      {note && (
        <p ref={message} role="status">
          {note}
        </p>
      )}
      {canSend && (
        <button disabled={pending} className="gc-primary" onClick={() => void send()}>
          <Send size={17} />
          Выбрать чат
        </button>
      )}
      <button className={canSend ? 'gc-secondary' : 'gc-primary'} onClick={save}>
        <Download size={18} />
        Сохранить картинку
      </button>
    </div>
  );
}
