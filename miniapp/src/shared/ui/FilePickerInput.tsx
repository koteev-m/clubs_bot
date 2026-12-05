import { createContext, useContext, useEffect, useRef, type ComponentPropsWithoutRef } from 'react';

// The cabinet stays mounted during Telegram authorization recovery. A file
// returned during this interval stays local until the current session resumes.
export const FilePickerSession = createContext({
  ready: true,
  isCurrent: () => !document.hidden,
});

export const useFileUploadReady = () => useContext(FilePickerSession).isCurrent;
export const fileUploadPaused = 'Загрузка приостановлена. После восстановления доступа выберите файл снова или повторите загрузку.';

type Props = Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'value' | 'onChange'> & {
  onFiles: (files: File[]) => void;
  onFilesWaiting?: (count: number) => void;
};

export function FilePickerInput({ onFiles, onFilesWaiting, ...props }: Props) {
  const session = useContext(FilePickerSession);
  const queued = useRef<File[]>();
  const latest = useRef({ session, onFiles, onFilesWaiting });
  latest.current = { session, onFiles, onFilesWaiting };

  useEffect(() => {
    function deliver() {
      if (!queued.current || !latest.current.session.ready || !latest.current.session.isCurrent()) return;
      const files = queued.current;
      queued.current = undefined;
      latest.current.onFilesWaiting?.(0);
      latest.current.onFiles(files);
    }
    deliver();
    document.addEventListener('visibilitychange', deliver);
    window.addEventListener('focus', deliver);
    window.addEventListener('pageshow', deliver);
    return () => {
      document.removeEventListener('visibilitychange', deliver);
      window.removeEventListener('focus', deliver);
      window.removeEventListener('pageshow', deliver);
    };
  }, [session.ready]);

  return <input {...props} type="file" onChange={(event) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (!files.length) return;
    if (!session.ready || !session.isCurrent()) {
      queued.current = files;
      onFilesWaiting?.(files.length);
    } else {
      queued.current = undefined;
      onFilesWaiting?.(0);
      onFiles(files);
    }
  }} />;
}
