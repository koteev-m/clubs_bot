import { useCallback, useEffect, useRef, useState } from 'react';
import { useTelegram } from '../../../app/providers/TelegramProvider';

export interface InitDataInfo {
  initData: string;
  platform: string;
  version: string;
  refreshEpoch: number;
  restoring: boolean;
}

const sdkRestoreTimeoutMs = 750;
const sdkRestoreIntervalMs = 50;
const foregroundBurstMs = 50;

/** Reads only Telegram's current in-memory credential. Hidden or empty SDK state never supplies a credential. */
export function useInitData() {
  const webApp = useTelegram();
  const isCredentialCurrent = useCallback(
    (credential: string) => Boolean(credential) && !document.hidden && webApp.initData === credential,
    [webApp],
  );
  const [info, setInfo] = useState<InitDataInfo>(() => ({
    initData: document.hidden ? '' : webApp.initData || '',
    platform: webApp.platform,
    version: webApp.version,
    refreshEpoch: 0,
    restoring: false,
  }));
  const hasReceivedCredential = useRef(Boolean(info.initData));

  useEffect(() => {
    let retry: number | undefined;
    let lastForegroundCheck: { type: string; at: number } | undefined;
    let restoreDeadline: number | undefined;
    const publish = (initData: string, restoring: boolean, recheck: boolean) => {
      if (initData) hasReceivedCredential.current = true;
      setInfo((previous) => {
        if (
          !recheck &&
          previous.initData === initData &&
          previous.restoring === restoring &&
          previous.platform === webApp.platform &&
          previous.version === webApp.version
        ) return previous;
        return {
          initData,
          platform: webApp.platform,
          version: webApp.version,
          refreshEpoch: previous.refreshEpoch + 1,
          restoring,
        };
      });
    };
    const refresh = (event?: Event) => {
      window.clearTimeout(retry);
      if (document.hidden) {
        lastForegroundCheck = undefined;
        restoreDeadline = undefined;
        publish('', false, false);
        return;
      }
      const initData = webApp.initData || '';
      if (initData || !hasReceivedCredential.current) {
        restoreDeadline = undefined;
        const now = performance.now();
        const duplicate = lastForegroundCheck && event?.type !== lastForegroundCheck.type &&
          now - lastForegroundCheck.at < foregroundBurstMs;
        const recheck = Boolean(event && initData && !duplicate);
        if (event && recheck) lastForegroundCheck = { type: event.type, at: now };
        publish(initData, false, recheck);
        return;
      }
      // Some WebViews briefly expose an empty SDK value during resume. Keep the
      // workspace hidden during this bounded wait, and only use newly observed SDK data.
      restoreDeadline ??= performance.now() + sdkRestoreTimeoutMs;
      const remaining = restoreDeadline - performance.now();
      publish('', remaining > 0, false);
      if (remaining > 0) retry = window.setTimeout(refresh, Math.min(remaining, sdkRestoreIntervalMs));
    };
    refresh();
    window.addEventListener('pageshow', refresh);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(retry);
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [webApp]);

  return { ...info, isCredentialCurrent };
}
