import { useCallback, useEffect, useRef, useState } from 'react';
import { useTelegram } from '../../../app/providers/TelegramProvider';

export interface InitDataInfo {
  initData: string;
  platform: string;
  version: string;
  refreshEpoch: number;
  restoring: boolean;
  recoverable?: boolean;
}

const sdkRestoreTimeoutMs = 750;
const sdkRestoreIntervalMs = 50;
const clientRestoreTimeoutMs = 5_000;
const clientRecoveryWindowMs = 30_000;
const clientRecoveryPollMs = 500;
const foregroundBurstMs = 100;

/** Reads only Telegram's current in-memory credential. Hidden or empty SDK state never supplies a credential. */
export function useInitData({ clientRecovery = false } = {}) {
  const webApp = useTelegram();
  const nativeInactive = useRef(clientRecovery && (webApp as { isActive?: boolean }).isActive === false);
  const inactive = useCallback(() => document.hidden || nativeInactive.current, []);
  const retrySdk = useRef<() => void>(() => {});
  const isCredentialCurrent = useCallback(
    (credential: string) => Boolean(credential) && !inactive() && webApp.initData === credential,
    [inactive, webApp],
  );
  const [info, setInfo] = useState<InitDataInfo>(() => ({
    initData: inactive() ? '' : webApp.initData || '',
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
    let recoveryDeadline: number | undefined;
    const resetForeground = () => { lastForegroundCheck = undefined; };
    const publish = (initData: string, restoring: boolean, recheck: boolean, recoverable = false) => {
      if (initData) hasReceivedCredential.current = true;
      setInfo((previous) => {
        if (
          !recheck &&
          previous.initData === initData &&
          previous.restoring === restoring &&
          Boolean(previous.recoverable) === recoverable &&
          previous.platform === webApp.platform &&
          previous.version === webApp.version
        ) return previous;
        return {
          initData,
          platform: webApp.platform,
          version: webApp.version,
          refreshEpoch: previous.refreshEpoch + 1,
          restoring,
          recoverable,
        };
      });
    };
    const refresh = (event?: Event) => {
      window.clearTimeout(retry);
      if (inactive()) {
        resetForeground();
        restoreDeadline = undefined;
        recoveryDeadline = undefined;
        publish('', false, false, clientRecovery && hasReceivedCredential.current);
        return;
      }
      const initData = webApp.initData || '';
      if (initData || !hasReceivedCredential.current) {
        restoreDeadline = undefined;
        recoveryDeadline = undefined;
        const now = performance.now();
        const duplicate = lastForegroundCheck && now - lastForegroundCheck.at < foregroundBurstMs &&
          event?.type !== 'retry' && (event?.type !== 'online' || lastForegroundCheck.type === event.type);
        const recheck = Boolean(event && initData && !duplicate);
        if (event && recheck) lastForegroundCheck = { type: event.type, at: now };
        publish(initData, false, recheck);
        return;
      }
      // Some WebViews briefly expose an empty SDK value during resume. Keep the
      // workspace hidden during this bounded wait, and only use newly observed SDK data.
      const now = performance.now();
      restoreDeadline ??= now + (clientRecovery ? clientRestoreTimeoutMs : sdkRestoreTimeoutMs);
      recoveryDeadline ??= now + clientRecoveryWindowMs;
      const remaining = restoreDeadline - now;
      const retained = clientRecovery && recoveryDeadline > now;
      const restoring = remaining > 0 && (!clientRecovery || retained);
      publish('', restoring, false, retained);
      if (restoring) retry = window.setTimeout(refresh, Math.min(remaining, sdkRestoreIntervalMs));
      else if (retained) retry = window.setTimeout(refresh, Math.min(clientRecoveryPollMs, recoveryDeadline - now));
    };
    const telegram = webApp as unknown as {
      isActive?: boolean;
      onEvent?: (type: string, callback: () => void) => void;
      offEvent?: (type: string, callback: () => void) => void;
    };
    type VisibilityHandler = (type: string, data?: { is_visible?: boolean }) => void;
    const bridge = (window as Window & { Telegram?: {
      WebView?: { onEvent?: (type: string, callback: VisibilityHandler) => void; offEvent?: (type: string, callback: VisibilityHandler) => void };
    } }).Telegram?.WebView;
    const activate = () => { nativeInactive.current = false; refresh(new Event('activated')); };
    const deactivate = () => { nativeInactive.current = true; refresh(); };
    const visibility: VisibilityHandler = (_type, data) => {
      if (data?.is_visible === true) activate();
      if (data?.is_visible === false) deactivate();
    };
    if (clientRecovery) {
      nativeInactive.current = telegram.isActive === false;
      telegram.onEvent?.('activated', activate);
      telegram.onEvent?.('deactivated', deactivate);
      if (typeof telegram.isActive !== 'boolean') bridge?.onEvent?.('visibility_changed', visibility);
    }
    retrySdk.current = () => { restoreDeadline = undefined; refresh(new Event('retry')); };
    refresh();
    window.addEventListener('pageshow', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('blur', resetForeground);
    if (clientRecovery) window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(retry);
      window.removeEventListener('pageshow', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('blur', resetForeground);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
      if (clientRecovery) {
        telegram.offEvent?.('activated', activate);
        telegram.offEvent?.('deactivated', deactivate);
        bridge?.offEvent?.('visibility_changed', visibility);
      }
    };
  }, [clientRecovery, inactive, webApp]);

  return { ...info, isCredentialCurrent, retryAuthorization: () => retrySdk.current(), closeMiniApp: () => webApp.close?.() };
}
