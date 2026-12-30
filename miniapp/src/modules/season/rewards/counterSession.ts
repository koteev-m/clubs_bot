// Keep the transfer screen in step with the same Telegram visibility signals
// as ClientAccess. The SDK bundled by older clients only forwards the bridge event.
type Visibility = (type: string, data?: { is_visible?: boolean }) => void;
type Events<T> = {
  onEvent?: (name: string, callback: T) => void;
  offEvent?: (name: string, callback: T) => void;
};

export function watchCounterSession(interrupt: (paused: boolean, offline: boolean) => void) {
  const telegram = (
    window as Window & {
      Telegram?: {
        WebApp?: Events<() => void> & { isActive?: boolean };
        WebView?: Events<Visibility>;
      };
    }
  ).Telegram;
  const app = telegram?.WebApp;
  const bridge = typeof app?.isActive === 'boolean' ? undefined : telegram?.WebView;
  const blocked = new Set<string>();
  const cleanups: (() => void)[] = [];

  function change(reason: string, away: boolean) {
    if (away) blocked.add(reason);
    else blocked.delete(reason);
    interrupt(blocked.size > 0 || document.hidden, navigator.onLine === false);
  }
  function listen(node: EventTarget, event: string, handler: () => void) {
    node.addEventListener(event, handler);
    cleanups.push(() => node.removeEventListener(event, handler));
  }
  const hide = () => change('telegram', true);
  const show = () => change('telegram', false);
  const visibility: Visibility = (_, data) => {
    if (data?.is_visible === false) hide();
    if (data?.is_visible === true) show();
  };
  app?.onEvent?.('deactivated', hide);
  app?.onEvent?.('activated', show);
  bridge?.onEvent?.('visibility_changed', visibility);
  listen(document, 'visibilitychange', () => change('visibility', document.hidden));
  listen(document, 'freeze', () => change('freeze', true));
  listen(document, 'resume', () => change('freeze', false));
  listen(window, 'pagehide', () => change('page', true));
  listen(window, 'pageshow', () => change('page', false));
  listen(window, 'blur', () => change('blur', true));
  listen(window, 'focus', () => change('blur', false));
  // The transport can recover without an online event. Suppress approval on
  // disconnect, but keep an explicit server check available in the foreground.
  listen(window, 'offline', () => interrupt(blocked.size > 0 || document.hidden, true));
  listen(window, 'online', () => interrupt(blocked.size > 0 || document.hidden, false));
  if (app?.isActive === false) hide();
  else if (document.hidden || navigator.onLine === false)
    interrupt(document.hidden, navigator.onLine === false);

  return () => {
    cleanups.forEach((remove) => remove());
    app?.offEvent?.('deactivated', hide);
    app?.offEvent?.('activated', show);
    bridge?.offEvent?.('visibility_changed', visibility);
  };
}
