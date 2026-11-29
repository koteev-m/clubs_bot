import { useEffect, useRef } from 'react';

export function GuestMusicPlayer({ src, title, start = false, onError }: {
  src: string; title: string; start?: boolean; onError?: () => void;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (start) void audio.current?.play().catch(() => { /* Native controls remain available after a gesture is required. */ });
  }, [src, start]);
  return <audio ref={audio} controls preload="metadata" aria-label={title} src={src}
    onError={onError} className="w-full max-w-xs" />;
}
