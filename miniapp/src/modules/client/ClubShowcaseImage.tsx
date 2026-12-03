import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { useClubRequestScope } from './clubRequestScope';
import { onboardingRequest } from './onboarding.api';
import { showcaseFormats, validShowcaseSource, type ShowcaseImageRef, type ShowcaseRef } from './clubShowcase.types';

export interface ShowcaseImageAccess {
  credential: string;
  path: string;
}

export default function ClubShowcaseImage({
  access, reference, image, variant, className, crop = false, decorative = false,
}: {
  access: ShowcaseImageAccess;
  reference: ShowcaseRef;
  image?: ShowcaseImageRef;
  variant: 'preview' | 'full';
  className: string;
  crop?: boolean;
  decorative?: boolean;
}) {
  const { credential, path } = access;
  const { assetId, alt, focusX, focusY } = reference;
  const url = validShowcaseSource(path, assetId, variant, image?.url) ? image?.url : undefined;
  return <ProtectedImage key={url ?? assetId} credential={credential} url={url} image={image}
    className={className} alt={decorative ? '' : alt} objectPosition={crop ? `${focusX * 100}% ${focusY * 100}%` : undefined} />;
}

function ProtectedImage({ credential, url, image, className, alt, objectPosition }: {
  credential: string;
  url?: string;
  image?: ShowcaseImageRef;
  className: string;
  alt: string;
  objectPosition?: string;
}) {
  const scope = useClubRequestScope();
  const [source, setSource] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const ticket = scope?.capture(credential, url);
    const current = () => !controller.signal.aborted && (!scope || scope.current(ticket));
    const untrack = scope?.track(ticket, () => controller.abort());
    let objectUrl: string | undefined;
    void onboardingRequest<Blob>(credential, url, {
      signal: controller.signal,
      isCurrent: current,
      responseType: 'blob',
      redirect: 'error',
    }).then((blob) => {
      if (!current()) return;
      if (!showcaseFormats.includes(blob.type) || !blob.size) {
        setFailed(true);
        return;
      }
      objectUrl = URL.createObjectURL(blob);
      setSource(objectUrl);
    }).catch((error: unknown) => {
      if (!current()) return;
      scope?.reject(ticket, error, url, 'GET');
      if (current()) setFailed(true);
    }).finally(untrack);
    return () => {
      controller.abort();
      untrack?.();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [credential, url, scope]);

  if (failed || !url) return <div className={className + ' cse-image-missing'} role={alt ? 'img' : undefined} aria-label={alt || undefined}>
    <ImageOff aria-hidden="true" size={20} />
  </div>;
  if (!source) return <div className={className + ' cse-image-missing'} aria-busy="true" />;
  return <img className={className} src={source} alt={alt} width={image?.width} height={image?.height}
    style={{ objectPosition }} decoding="async" onError={() => setFailed(true)} />;
}
