import { useEffect, useState } from 'react';
import { Copy, Download, Send } from 'lucide-react';
import { loadShowcaseImage } from '../guest-cabinet/guest-api';
import { when, type PromoNight, type Saved, type Run } from './promo';

type TelegramShare = {
  shareMessage?: (id: string, callback: (ok: boolean) => void) => void;
  isVersionAtLeast?: (v: string) => boolean;
};
export function PromoShare({
  saved,
  night,
  credential,
  club,
  name,
  run,
}: {
  saved: Saved;
  night: PromoNight;
  credential: string;
  club: string;
  name: string;
  run: Run;
}) {
  const [note, setNote] = useState('');
  const [url, setUrl] = useState('');
  const path = saved.named ? undefined : saved.poster?.full.url;
  useEffect(() => {
    setUrl('');
    if (!path) return;
    const controller = new AbortController();
    let src = '';
    void loadShowcaseImage({ credential, clubId: club, scopeId: night.id }, path, controller.signal)
      .then((blob) => {
        if (!controller.signal.aborted) {
          src = URL.createObjectURL(blob);
          setUrl(src);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setNote('Афишу не удалось загрузить. Ссылка доступна.');
      });
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [club, credential, night.id, path]);
  const text = [
    saved.title,
    name,
    when(night.start, night.timezone),
    'Приглашает ' + saved.author,
    saved.conditions,
    'Запись до ' + when(saved.cutoff!, night.timezone),
    'Вход до ' + when(saved.until!, night.timezone),
    saved.link,
  ]
    .filter(Boolean)
    .join('\n');
  const api = (window as unknown as { Telegram?: { WebApp?: TelegramShare } }).Telegram?.WebApp;
  return (
    <section className="pc-card">
      <h2>{saved.named ? 'Личное приглашение' : 'Карточка для друзей'}</h2>
      {saved.named && <p>Подтвердить сможет только указанный аккаунт. До подтверждения место зарезервировано.</p>}
      {url && <img className="pc-poster" src={url} alt={saved.poster?.full.alt || 'Афиша вечеринки'} />}
      <p className="pc-copy">{text}</p>
      {!saved.named && api?.shareMessage && api.isVersionAtLeast?.('8.0') && (
        <button
          className="pc-main"
          onClick={() => {
            run({ action: 'prepare', list: saved.list, linkId: saved.linkId }, (result) => {
              if (!result.prepared || result.link !== saved.link) {
                setNote('Обновите ссылку или скопируйте текст.');
                return;
              }
              try {
                api.shareMessage?.(result.prepared, (ok) =>
                  setNote(ok ? 'Telegram принял сообщение. Доставка не проверялась.' : 'Выбор чата отменён.'),
                );
              } catch {
                setNote('Скопируйте текст и ссылку.');
              }
            });
          }}
        >
          <Send />
          Выбрать чаты в Telegram
        </button>
      )}
      <button
        onClick={() => {
          if (!navigator.clipboard) {
            setNote('Выделите текст и ссылку выше.');
            return;
          }
          void navigator.clipboard.writeText(text).then(
            () => setNote('Текст со ссылкой скопирован.'),
            () => setNote('Выделите текст и ссылку выше.'),
          );
        }}
      >
        <Copy />
        Скопировать текст и ссылку
      </button>
      {url && (
        <a href={url} download="poster">
          <Download />
          Скачать афишу
        </a>
      )}
      {note && <p role="status">{note}</p>}
    </section>
  );
}
