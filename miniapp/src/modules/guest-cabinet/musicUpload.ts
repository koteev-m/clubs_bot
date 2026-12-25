import axios from 'axios';
import { commandKey } from '../../shared/api/commandKey';
import { errorStatus, type guestApi } from './guest-api';
import type { MusicWorkspace, Release } from './GuestMusic';

export type MediaKind = 'audio' | 'cover';
export type Draft = Pick<Release, 'title' | 'artist' | 'type'> & { nightId: string | null };

const formats = {
  audio: { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg' },
  cover: { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' },
};
const aliases: Record<string, string> = {
  'audio/x-m4a': 'audio/mp4', 'audio/m4a': 'audio/mp4', 'audio/mp3': 'audio/mpeg',
  'audio/x-aac': 'audio/aac', 'application/ogg': 'audio/ogg', 'image/jpg': 'image/jpeg',
};
export const media = {
  audio: { limit: 50, types: 'MP3, M4A, AAC, OGG', label: 'Аудиофайл' },
  cover: { limit: 5, types: 'JPG, PNG, WebP', label: 'Обложка' },
};

export function acceptMedia(kind: MediaKind) {
  const types = formats[kind];
  return [...new Set(Object.values(types)), ...Object.keys(types).map(ext => '.' + ext)].join(',');
}

function mediaType(kind: MediaKind, file: File) {
  const byExtension: Record<string, string> = formats[kind];
  const ext = /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase();
  const expected = ext && Object.prototype.hasOwnProperty.call(byExtension, ext) ? byExtension[ext] : undefined;
  const declared = file.type.toLowerCase().split(';')[0].trim();
  // Files on iOS sometimes returns an empty or generic type for an otherwise supported extension.
  const mime = !declared || declared === 'application/octet-stream' ? expected : aliases[declared] ?? declared;
  if (!mime || !Object.values(byExtension).includes(mime) || (ext && expected !== mime)) return;
  return mime;
}

export function mediaProblem(kind: MediaKind, file: File) {
  const { limit, types } = media[kind];
  if (!file.size) return 'Файл пуст. Выберите другой файл.';
  if (file.size > limit * 1024 ** 2) return 'Файл больше ' + limit + ' МиБ. Выберите файл меньшего размера.';
  if (!mediaType(kind, file)) return 'Этот формат файла не поддерживается. Выберите ' + types + '.';
}

export function mediaError(kind: MediaKind, error: unknown) {
  const { types, limit } = media[kind];
  switch (errorStatus(error)) {
    case 413: return 'Слишком большой файл. Выберите файл до ' + limit + ' МиБ.';
    case 415: return 'Этот формат файла не поддерживается. Выберите ' + types + '.';
    case 400: return 'Не удалось прочитать файл. Выберите его заново.';
    default: return 'Сервер не подтвердил загрузку. Проверьте соединение и повторите попытку.';
  }
}

export async function uploadMedia(base: string, credential: string, release: Release,
  kind: MediaKind, file: File, signal: AbortSignal) {
  const mime = mediaType(kind, file);
  if (!mime || mediaProblem(kind, file)) throw new Error('Invalid file');
  const data = new FormData();
  data.set('file', file.type === mime ? file : file.slice(0, file.size, mime), file.name);
  const result = await axios.post<Release>(base + '/' + release.id + '/' + kind + '?revision=' + release.revision, data, {
    headers: { 'X-Telegram-Init-Data': credential }, timeout: 300_000, signal,
  });
  const saved = result.data;
  if (!saved || saved.id !== release.id || saved.published || !saved.revision ||
    !(kind === 'audio' ? saved.hasAudio : saved.hasCover)) throw new Error('Missing upload receipt');
  return saved;
}

// Staff releases are served newest first. A draft can move to a later page
// while another employee adds music. Only accept the exact release ID.
export async function findStaffRelease(
  request: ReturnType<typeof guestApi>, base: string, id: string, signal: AbortSignal,
) {
  let before: string | null = null;
  for (;;) {
    const page: MusicWorkspace = await request<MusicWorkspace>(
      base + (before ? '?before=' + encodeURIComponent(before) : ''), { signal },
    );
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const found = page.catalogue.items.find(item => item.id === id);
    const next: string | null = page.catalogue.next;
    if (found || !page.upload || !next || BigInt(next) <= BigInt(id)) return { page, found, before };
    if (before && BigInt(next) >= BigInt(before)) throw new Error('Invalid catalogue cursor');
    before = next;
  }
}

export class CreationStorageError extends Error {}

// The server authorizes every command, including replays. This is only a local lookup
// for an unresolved operation. Do not persist initData, file names, form text or file bytes.
export async function pendingCreation(credential: string, club: string, draft: Draft) {
  try {
    const actor = JSON.parse(new URLSearchParams(credential).get('user') ?? 'null')?.id;
    if (!Number.isSafeInteger(actor) || actor < 1) throw new CreationStorageError();
    const data = new TextEncoder().encode(JSON.stringify([actor, club, draft]));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    const slot = 'nc.music.pending.' + Array.from(digest, n => n.toString(16).padStart(2, '0')).join('');
    const stored = localStorage.getItem(slot);
    const key = stored && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(stored) ? stored : commandKey();
    // A failed write must never turn into a second, unrelated create command.
    // A stored key can still be replayed when storage becomes read-only.
    if (key !== stored) {
      localStorage.setItem(slot, key);
      if (localStorage.getItem(slot) !== key) throw new CreationStorageError();
    }
    return {
      key,
      clear() {
        try {
          if (localStorage.getItem(slot) === key) localStorage.removeItem(slot);
        } catch { /* Replaying the same key is safe if storage has become unavailable. */ }
      },
    };
  } catch { throw new CreationStorageError(); }
}
