import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  CheckCircle2,
  Radio,
  RefreshCw,
  ArrowUpRight,
  ScanLine,
  Tablet,
  WifiOff,
  Sparkles,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import './station.css';

// This bundle is separate from the Mini App: no Telegram SDK, session storage, analytics or outbound resources.
type Status = {
  state: string;
  name?: string;
  point?: string;
  event?: string;
  frame?: string;
  remainingMs?: number;
  launch?: string;
  common?: string;
  branded?: string;
};

async function post(path: string, value = '', timeout = 5500): Promise<Status> {
  const abort = new AbortController();
  const stop = setTimeout(() => abort.abort(), timeout);
  try {
    const response = await fetch('/season/api/' + path, {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'X-Season-Page': '1' },
      body: JSON.stringify({ value }),
      signal: abort.signal,
      referrerPolicy: 'no-referrer',
    });
    if (!response.ok) throw new Error('not_ready');
    return await response.json();
  } finally {
    clearTimeout(stop);
  }
}

const statusText: Record<string, [string, string]> = {
  control: [
    'Первое чтение прошло',
    'Уберите телефон от метки и коснитесь ещё раз. Это проверка точки, игровой отметки не будет.',
  ],
  verified: [
    'Метка проверена',
    'В кабинете владельца обновите состояние точки и включите её. При проверке награды не выдаются.',
  ],
  paused: ['Паспорт на паузе', 'Всё, что вы собрали ранее, сохранено.'],
  closed: [
    'Сейчас отметка закрыта',
    'Проверьте даты и время заданий. В Telegram откройте гостевой кабинет клуба → Профиль → Паспорт сезона.',
  ],
  unavailable: ['Клуб недоступен', 'Сейчас открыть паспорт через эту точку нельзя. Ваш прогресс сохранён.'],
  disabled: [
    'Точка отключена',
    'Проверьте доступные способы. В Telegram откройте гостевой кабинет клуба → Профиль → Паспорт сезона.',
  ],
  offline: ['Нет связи', 'Проверьте интернет и попробуйте снова. Пока ничего не начислено.'],
  working: ['Проверяем точку…', ''],
  retry: ['Коснитесь ещё раз', 'Поднесите телефон к метке и откройте новое уведомление.'],
  rescan: ['Сканируйте новый код', 'Наведите камеру телефона на текущий QR в зале.'],
};

function Brand() {
  return (
    <div className="brand">
      <Sparkles size={19} />
      Night Concierge
    </div>
  );
}

function onward(name?: string, launch?: string, branded = false) {
  if (
    !name ||
    !launch ||
    !/^[a-zA-Z][a-zA-Z0-9_]{1,28}bot$/i.test(name) ||
    !/^gc_[1-9]\d{0,18}_x_[0-9a-f]{32}$/.test(launch)
  )
    return;
  return 'https://t.me/' + name + (branded ? '?start=' : '?startapp=') + launch;
}

function Tap({ data }: { data: string }) {
  const [status, set] = useState<Status>({ state: 'working' });
  const [attempt, next] = useState(0);
  const [left, setLeft] = useState(false);
  const qr = data.startsWith('q.');
  useEffect(() => {
    let disposed = false;
    let sent = false;
    const run = () => {
      if (sent || document.visibilityState !== 'visible') return;
      sent = true;
      if (data.length > 95 || !data) {
        set({ state: 'invalid' });
        return;
      }
      set({ state: 'working' });
      post('exchange', data).then(
        (reply) => {
          if (!disposed) set(reply);
        },
        () => {
          if (!disposed) set({ state: 'offline' });
        },
      );
    };
    run();
    document.addEventListener('visibilitychange', run);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', run);
    };
  }, [attempt, data]);
  const choose = status.state === 'choose';
  const common = onward(status.common, status.launch);
  const branded = onward(status.branded, status.launch, true);
  const [title, detail] = statusText[status.state] ?? statusText[qr ? 'rescan' : 'retry'];
  return (
    <main className="tap">
      <Brand />
      <div className="tap-body">
        <div className="mark">{status.state === 'offline' ? <WifiOff /> : qr ? <ScanLine /> : <Radio />}</div>
        <span>Паспорт сезона</span>
        <h1>{left ? 'Переход отменён' : choose ? status.name : title}</h1>
        {left ? (
          <p>
            Здесь ничего не добавлено. Если передумаете, {qr ? 'отсканируйте код' : 'коснитесь метки'} ещё
            раз.
          </p>
        ) : choose ? (
          <>
            <p>
              {common && branded ? 'Выберите, где открыть паспорт.' : 'Откройте паспорт в Telegram.'} Если
              отметки ещё нет, подтвердите её в приложении.
            </p>
            {common && (
              <a href={common} rel="noreferrer">
                Night Concierge <ArrowUpRight />
              </a>
            )}
            {branded && (
              <a className={common ? 'alt' : ''} href={branded} rel="noreferrer">
                Бот клуба <ArrowUpRight />
              </a>
            )}
            <button className="quiet" onClick={() => setLeft(true)}>
              Отменить
            </button>
          </>
        ) : (
          <>
            <p>{detail}</p>
            {status.state === 'offline' && (
              <button onClick={() => next((v) => v + 1)}>
                <RefreshCw />
                Повторить
              </button>
            )}
          </>
        )}
      </div>
      <small>Самостоятельная отметка для игры. Личный вход учитывается отдельно.</small>
    </main>
  );
}

function Pair({ restart }: { restart: () => void }) {
  const [value, setValue] = useState('');
  const [state, set] = useState('');
  const code = value.replace(/\s/g, '').toLowerCase();
  return (
    <form
      autoComplete="off"
      onSubmit={async (event) => {
        event.preventDefault();
        if (state === 'waiting') return;
        set('waiting');
        try {
          await post('display/pair', code);
          setValue('');
          restart();
        } catch {
          set('failed');
        }
      }}
    >
      <Tablet size={36} />
      <h1>Подключить экран</h1>
      <p>В кабинете владельца выберите «Паспорт сезона» → «Точки отметки» → «Подключить планшет».</p>
      <label>
        Одноразовый код подключения
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={19}
        />
      </label>
      {state === 'failed' && (
        <small role="alert">
          Подключение не подтверждено. Проверьте связь и обновите страницу. Если экран не подключён, получите
          новый код в кабинете.
        </small>
      )}
      <button disabled={state === 'waiting' || !/^[a-f0-9]{16}$/.test(code)}>Подключить</button>
    </form>
  );
}

const displayText: Record<string, [string, string]> = {
  verified: ['Планшет подключён', 'Сверьте название точки и включите её в кабинете владельца.'],
  working: ['Синхронизация…', ''],
  offline: ['Нет связи', 'Экран вернётся к показу после проверки связи.'],
  closed: ['Отметка закрыта', 'Код появится автоматически во время задания.'],
  paused: ['Паспорт на паузе', 'До возобновления код скрыт.'],
  unavailable: ['Клуб недоступен', 'Проверьте доступность гостевого кабинета.'],
};

function Display() {
  const [status, set] = useState<Status>({ state: 'working' });
  const [generation, reset] = useState(0);
  const last = useRef(0);
  const restart = useCallback(() => {
    set({ state: 'working' });
    reset((n) => n + 1);
  }, []);
  useEffect(() => {
    let run = 0;
    let timer = 0;
    let hide = 0;
    const clear = () => {
      run++;
      clearTimeout(timer);
      clearTimeout(hide);
    };
    const sync = async () => {
      clearTimeout(timer);
      const mine = ++run;
      const start = performance.now();
      const wall = Date.now();
      if (document.hidden) {
        set({ state: 'working' });
        return;
      }
      try {
        if (!navigator.onLine) throw new Error('offline');
        const fresh = await post('display/status', '', 3500);
        if (run !== mine || document.hidden) return;
        clearTimeout(hide);
        const elapsed = Math.max(Date.now() - wall, performance.now() - start);
        if (fresh.state === 'show') {
          const safe = Math.min(7600, fresh.remainingMs ?? 0) - elapsed - 300;
          if (safe < 50) throw new Error('expired');
          last.current = wall;
          hide = window.setTimeout(() => set({ state: 'working' }), safe);
        }
        set(fresh);
        if (fresh.state === 'pair') return;
      } catch {
        if (run === mine) set({ state: 'offline' });
      }
      if (run === mine) timer = window.setTimeout(sync, 3000);
    };
    const sleep = () => {
      clear();
      set({ state: navigator.onLine ? 'working' : 'offline' });
    };
    const wake = () => {
      sleep();
      if (!document.hidden) void sync();
    };
    const detectSleep = window.setInterval(() => {
      if (last.current && Date.now() - last.current > 8000) {
        last.current = 0;
        wake();
      }
    }, 750);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('pageshow', wake);
    window.addEventListener('pagehide', sleep);
    window.addEventListener('online', wake);
    window.addEventListener('offline', sleep);
    window.addEventListener('focus', wake);
    void sync();
    return () => {
      clear();
      last.current = 0;
      clearInterval(detectSleep);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pageshow', wake);
      window.removeEventListener('pagehide', sleep);
      window.removeEventListener('online', wake);
      window.removeEventListener('offline', sleep);
      window.removeEventListener('focus', wake);
    };
  }, [generation]);
  const [title, detail] = displayText[status.state] ?? displayText.offline;
  if (status.state === 'pair')
    return (
      <main className="tap">
        <Brand />
        <Pair key={generation} restart={restart} />
      </main>
    );
  if (status.state !== 'show' || !status.frame)
    return (
      <main className="waiting">
        <Brand />
        <div>
          {status.state === 'verified' ? <CheckCircle2 /> : <Radio />}
          <span>
            {status.name} {status.point && ' · ' + status.point}
          </span>
          <h1>{title}</h1>
          <p>{detail}</p>
        </div>
      </main>
    );
  return (
    <main className="display">
      <div className="copy">
        <Brand />
        <span>{status.name}</span>
        <h1>Наведите камеру телефона</h1>
        <p>Подтвердите игровую отметку в Telegram</p>
        <small>{status.event}</small>
      </div>
      <div className="frame">
        <QRCodeSVG
          role="img"
          aria-label="Код для гостей"
          value={status.frame}
          level="M"
          size={560}
          includeMargin
        />
      </div>
    </main>
  );
}

const color = window.matchMedia('(prefers-color-scheme: light)');
const palette = () => (document.documentElement.dataset.theme = color.matches ? 'light' : 'dark');
palette();
color.addEventListener('change', palette);
const display = location.pathname === '/season/screen';
document.title = display ? 'Экран клуба · Паспорт сезона' : 'Отметка · Паспорт сезона';
const station = createRoot(document.getElementById('station')!);
let reading = 0;
function receive() {
  const proof = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  station.render(display ? <Display /> : <Tap data={proof} key={++reading} />);
}
receive();
// Another system link can reuse the same browser tab and replace only the fragment.
if (!display) window.addEventListener('hashchange', receive);
