import { OnboardingError } from './onboarding.api';
import type { Home } from '../guest-cabinet/guest-api';

export interface ShowcaseRef {
  assetId: string;
  alt: string;
  focusX: number;
  focusY: number;
}

export interface ShowcaseImageRef {
  url: string;
  width: number;
  height: number;
}

export interface ShowcaseAsset {
  full: ShowcaseImageRef;
  preview: ShowcaseImageRef;
}

export interface ShowcaseDraft {
  logo?: ShowcaseRef | null;
  logoPresentation?: NonNullable<Home['media']>['logoPresentation'];
  cover?: ShowcaseRef | null;
  photos: ShowcaseRef[];
  poster?: ShowcaseRef | null;
  title?: string | null;
  description?: string | null;
}

export interface ShowcaseSnapshot {
  version: string;
  publishedVersion: string | null;
  draft: ShowcaseDraft;
  assets: Record<string, ShowcaseAsset>;
  club: { name: string; description?: string | null };
  night?: { id: string; title?: string | null; startsAt: string; endsAt: string; timezone: string };
}

export type ShowcaseUpload = ShowcaseAsset & { assetId: string };

const assetIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const versionPattern = /^[1-9][0-9]{0,18}$/;
export const showcaseFormats = ['image/jpeg', 'image/png'];
export const maxShowcaseBytes = 1_835_008;
export const maxShowcasePhotos = 8;

export const newShowcaseRef = (assetId: string): ShowcaseRef => ({
  assetId,
  alt: '',
  focusX: 0.5,
  focusY: 0.5,
});

export function validShowcaseSource(path: string, assetId: string, variant: 'preview' | 'full', url?: string) {
  return assetIdPattern.test(assetId) && url === `${path}/assets/${assetId}/${variant}`;
}

export function validShowcaseUpload(received: ShowcaseUpload, path: string) {
  return received && ['preview', 'full'].every((key) => {
    const variant = key as 'preview' | 'full';
    const image = received[variant];
    return validShowcaseSource(path, received.assetId, variant, image?.url)
      && Number.isSafeInteger(image?.width) && image.width > 0
      && Number.isSafeInteger(image?.height) && image.height > 0;
  });
}

export function canonicalDraft(draft: ShowcaseDraft, night: boolean): ShowcaseDraft {
  const ref = (value?: ShowcaseRef | null) => value ? {
    assetId: value.assetId,
    alt: value.alt.trim(),
    focusX: value.focusX,
    focusY: value.focusY,
  } : null;
  return night
    ? {
      title: draft.title?.trim() || null,
      description: draft.description?.trim() || null,
      poster: ref(draft.poster),
      photos: [],
    }
    : {
      logo: ref(draft.logo),
      logoPresentation: draft.logoPresentation ?? 'MARK_AND_NAME',
      cover: ref(draft.cover),
      photos: draft.photos.map((photo) => ref(photo)!),
    };
}

export function checkShowcaseSnapshot(received: ShowcaseSnapshot, nightId?: string) {
  if (!received || !versionPattern.test(received.version)
    || (received.publishedVersion != null && !versionPattern.test(received.publishedVersion))
    || !received.draft || !received.assets || !Array.isArray(received.draft.photos)
    || typeof received.club?.name !== 'string'
    || received.night?.id !== nightId) {
    throw new OnboardingError(502, 'invalid_response');
  }
}

export function showcaseErrorMessage(error: unknown) {
  if (!(error instanceof OnboardingError)) return undefined;
  switch (error.code) {
    case 'version_conflict': return 'Черновик изменился. Откройте актуальную версию перед сохранением.';
    case 'showcase_quota_exceeded': return 'Хранилище клуба заполнено. Освободите место, убрав ненужные изображения из черновика и витрины.';
    case 'showcase_busy': return 'Сейчас обрабатывается другое изображение. Повторите загрузку чуть позже.';
    case 'invalid_showcase_image': return 'Не удалось открыть файл. Проверьте формат и размер изображения.';
    case 'invalid_response': return 'Не удалось проверить ответ сервера. Обновите редактор.';
  }
  if (error.status === 413) return 'После подготовки файл слишком велик. Уменьшите разрешение или сохраните фото в JPEG до 1,75 МиБ.';
  if (error.status === 415) return 'Сервер не распознал формат. Сохраните файл заново в JPEG или PNG.';
  return undefined;
}
