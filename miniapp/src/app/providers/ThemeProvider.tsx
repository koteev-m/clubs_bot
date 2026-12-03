import { useEffect, useState } from 'react';
import { useTelegram } from './TelegramProvider';

/** Selects the shared palette while following Telegram theme changes. */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const webApp = useTelegram();
  const [scheme, setScheme] = useState(webApp.colorScheme);

  useEffect(() => {
    const listener = () => {
      setScheme(webApp.colorScheme);
    };
    listener();
    webApp.onEvent('themeChanged', listener);
    return () => webApp.offEvent('themeChanged', listener);
  }, [webApp]);

  return <div data-theme={scheme}>{children}</div>;
}
