import { useState } from 'react';
import { Counter, StoppedCounter, type CounterPage } from './RewardCounter';
import { RewardOffice } from './RewardOffice';
import { ClubGuestProgramStaff } from '../../client/ClubGuestProgramStaff';
import * as guestTransport from '../../guest-cabinet/guest-api';
import { TelegramProvider } from '../../../app/providers/TelegramProvider';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { editorIssue, template } from './RewardCreator';
import { Cover } from './RewardKit';
import { RewardReport, visitsPerGuest } from './RewardReport';
import { RewardGuest } from './RewardGuest';
import {
  guarantee,
  hours,
  problem,
  ruleText,
  type Api,
  type Goal,
  type Office,
  type Outcome,
  type Offer,
  type Right,
  type Stock,
  type Terms,
  type Ticket,
  type Wallet,
} from './model';
import { ISSUE_POLL_MS, readMoment, useRewards, type Channel, type ReadMoment } from './useRewards';

const now = '2027-01-01T02:30:00Z';
const zone = 'Europe/Moscow';
const goal: Goal = {
  name: 'Личные визиты',
  edition: 3,
  future: true,
  source: 'visit',
  start: '2027-01-01',
  end: '2027-01-25',
  launch: '2027-01-02',
  repeat: false,
  kind: 'count',
  cutoff: null,
  period: 'range',
  window: 7,
  steps: [
    { count: 2, label: 'Свой' },
    { count: 3, label: 'Старожил' },
  ],
  dates: ['2027-01-02', '2027-01-09', '2027-01-16'],
};
const office: Office = {
  club: '1',
  now,
  zone,
  paused: false,
  goals: [goal],
  offers: [],
  permissions: ['manage', 'stock'],
  staff: [{ id: 'hall', name: 'Анна', role: 'FLOOR_MANAGER', grants: ['issue'] }],
  cases: [],
};
const terms: Terms = {
  ...template(office).terms,
  name: 'Зимняя встреча',
  place: 'Сцена',
  instructions: 'У стойки',
  items: [
    { kind: 'gift', name: 'Шарф', quantity: 1 },
    { kind: 'privilege', name: 'Предпродажа', quantity: null },
  ],
};
const finite: Stock = {
  original: 1,
  total: 1,
  free: 0,
  reserved: 1,
  occupied: 1,
  delivered: 0,
  pledged: 0,
  handing: 0,
  review: 0,
};
const gift: Offer = {
  id: 'winter',
  revision: 2,
  goal,
  state: 'LIVE',
  terms,
  left: null,
  lines: [
    finite,
    {
      ...finite,
      free: null,
      reserved: 0,
      total: null,
      original: null,
      occupied: 0,
    },
  ],
};
const right: Right = {
  id: 'one',
  offer: gift.id,
  reference: 'Q17',
  revision: 1,
  cycle: 1,
  state: 'OPEN',
  date: '2027-01-01',
  earned: now,
  expires: '2027-01-08T02:30:00Z',
  soon: false,
  inHours: true,
  confirmed: true,
};
const wallet: Wallet = {
  club: '1',
  now,
  zone,
  paused: false,
  offers: [gift],
  rights: [right],
  preferences: { revision: 0, earned: false, ending: false },
  inbox: [],
};
beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  vi.stubGlobal('crypto', {
    randomUUID: vi.fn().mockReturnValue('one-command'),
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe('Offer safety', () => {
  it('previews published club art without requiring showcase editing, and releases it after a scope change', async () => {
    const image = '657e9d1a-a8a9-4234-8465-000000000001';
    const offer = { ...gift, terms: { ...terms, image } };
    const get = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        headers: new Headers({ 'content-type': 'image/png' }),
        blob: async () => new Blob(['fixture'], { type: 'image/png' }),
      })
      .mockResolvedValueOnce(new Response('', { status: 404 }));
    vi.stubGlobal('fetch', get);
    const cover = (clubId: string) => (
      <Cover tag="Обложка" offer={offer} access={{ clubId, credential: 'owner' }} />
    );
    const { container, rerender } = render(cover('1'));
    await waitFor(() => expect(container.querySelector('img')?.src).toMatch(/^data:image\/png;base64,/));
    expect(get).toHaveBeenCalledWith(
      '/api/guest-cabinet/clubs/1/showcase/0/' + image + '/preview',
      expect.objectContaining({ mode: 'same-origin', cache: 'no-store' }),
    );
    rerender(cover('2'));
    expect(container.querySelector('img')).toBeNull();
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(container.querySelector('img')).toBeNull();
  });
  it('starts unbranded and omits commitments from a new revision', () => {
    expect(template(office).terms.name).toBe('');
    expect(editorIssue(office, terms)).toBe('');
    const copy = template({ ...office, goals: [goal, { ...goal, edition: 4 }] }, gift, true);
    expect(copy.previous).toBe(gift.id);
    expect(copy.terms).toMatchObject({ edition: 4, guarantee: null });
    expect(copy.terms.items.map((it) => it.quantity)).toEqual([0, null]);
    expect(problem(copy.terms, goal)).toContain('тираж');
    expect(gift.terms.items[0].quantity).toBe(1);
  });
  it('rejects an unfunded guarantee while preserving a personal promise', () => {
    const one = { ...terms, items: terms.items.slice(0, 1) };
    expect(problem(one, goal)).toContain('альтернативу');
    expect(problem({ ...one, guarantee: 2 }, goal)).toContain('Гарантия');
    expect(problem({ ...one, guarantee: 1 }, goal)).toBe('');
    const single = guarantee({ ...one, guarantee: 1 });
    expect(single).toContain('обеспечен');
    expect(single).toContain('подтвердится первым');
    expect(single).toContain('кто раньше выполнил задание');
    expect(single).toContain('Открывать паспорт первым не нужно');
    expect(guarantee({ ...one, guarantee: 9, perGuest: 1 })).toContain('По одному на гостя');
    expect(guarantee({ ...one, guarantee: 14, perGuest: 2 })).toContain('цикл занимает одно место');
    expect(guarantee(terms)).toContain('Предпродажа');
  });
  it.each(['either', 'self'])('rejects %s in every step', (source) => {
    expect(editorIssue({ ...office, goals: [{ ...goal, source }] }, terms)).toContain('личным');
  });
  it.each(['privilege', 'invitation', 'service'] as const)(
    'explains allocation without promising an object for %s',
    (kind) => {
      const item = { kind, name: 'Мастер-класс', quantity: 1 };
      const promise = guarantee({ ...terms, items: [item], guarantee: 1 });
      expect(promise).toContain('Одно место');
      expect(promise).toContain('кто раньше выполнил задание');
      expect(promise).not.toContain('подарок');
    },
  );
  it('requires an issuer and stock permission for limited editions', () => {
    expect(editorIssue({ ...office, staff: [] }, terms)).toContain('назначения');
    expect(editorIssue(office, { ...terms, handlers: ['absent'] })).toContain('назначения');
    expect(editorIssue({ ...office, permissions: ['manage'] }, terms)).toContain('остатками');
    expect(editorIssue({ ...office, offers: [gift] }, terms)).toContain('ступень');
    expect(template({ ...office, offers: [gift] }).terms.step).toBe(3);
  });
  it('distinguishes two streaks, overnight hours and an inclusive early arrival', () => {
    const series: Goal = { ...goal, kind: 'series', window: 2 };
    expect(ruleText({ ...series, period: 'window' }, 2)).toContain('с первого зачёта');
    expect(ruleText({ ...series, period: 'rolling' }, 2)).toContain('Любая серия за 2');
    expect(ruleText({ ...goal, kind: 'early', cutoff: '03:00' }, 2)).toContain('03:00 включительно');
    expect(hours({ ...terms, weekdays: [5], from: '23:00', until: '02:00' })).toBe(
      'Пт · 23:00–02:00 следующего дня',
    );
  });
});
function desk(api: Api) {
  const inner = { current: undefined };
  const back = vi.fn();
  render(
    <RewardGuest credential="synthetic" request={api} club="Полюс" url="/club/1" inner={inner} back={back} />,
  );
  return back;
}
const openGift = async () => fireEvent.click(await screen.findByRole('button', { name: /Зимняя встреча/ }));
describe('Personal rights', () => {
  it('only a deliberate choice can take the fallback', async () => {
    const load = vi.fn().mockResolvedValue(wallet);
    desk(load);
    await openGift();
    expect(screen.queryByRole('button', { name: /Выбрать · Шарф/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Принять замену/ })).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Решить позже' }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(3));
    expect(load.mock.calls[1][1].data).toMatchObject({
      id: right.id,
      action: 'later',
      revision: 1,
    });
    expect(load.mock.calls[1][1].data.option).toBeUndefined();
  });
  it('offers the guaranteed unit when the public counter already reads zero', async () => {
    const offer = {
      ...gift,
      terms: { ...terms, guarantee: 1, items: terms.items.slice(0, 1) },
    };
    desk(vi.fn().mockResolvedValue({ ...wallet, offers: [offer] }));
    await openGift();
    expect(screen.getByRole('button', { name: /Выбрать · Шарф/ })).toBeTruthy();
    expect(screen.queryByText('Доступна замена')).toBeNull();
  });
  it('a previous unreserved selection can become unavailable', async () => {
    desk(
      vi.fn().mockResolvedValue({
        ...wallet,
        rights: [{ ...right, state: 'CHOSEN', item: 0 }],
      }),
    );
    await openGift();
    expect(screen.getByText(/Варианта «Шарф» сейчас нет/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Принять замену · Предпродажа/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Зарезервировать/ })).toBeNull();
  });
  it.each(['HANDOFF', 'REVIEW'])('does not change selection or show a code in %s', async (state) => {
    desk(
      vi.fn().mockResolvedValue({
        ...wallet,
        rights: [{ ...right, state, item: 1 }],
      }),
    );
    await openGift();
    expect(
      screen.queryByRole('button', {
        name: /Выбрать|Принять|Получить|Отменить резерв/,
      }),
    ).toBeNull();
    expect(screen.queryByRole('img', { name: /код получения/ })).toBeNull();
  });
  it('retains the actual receipt without debt or a deadline after correction', async () => {
    const receipt = {
      ...right,
      item: 1,
      state: 'DELIVERED',
      confirmed: false,
      receipt: 'received',
      delivered: now,
    };
    desk(vi.fn().mockResolvedValue({ ...wallet, rights: [receipt] }));
    fireEvent.click(await screen.findByRole('button', { name: /История/ }));
    await openGift();
    expect(screen.getByText(/Квитанция №/)).toBeTruthy();
    expect(screen.getByText(/Ничего возвращать/)).toBeTruthy();
    expect(screen.getByText(/Доступ предоставлен ·/)).toBeTruthy();
    expect(screen.queryByText(/Вручение подтверждено/)).toBeNull();
    expect(screen.queryByText(/Использовать до/)).toBeNull();
  });
});
function waiting<T>() {
  let fulfill!: (data: T) => void;
  const response = new Promise<T>((done) => {
    fulfill = done;
  });
  return { response, fulfill };
}
describe('Private scope and command freshness', () => {
  it('ignores a late fetch from another club or credential', async () => {
    const slow = waiting<Wallet>();
    const first = vi.fn().mockReturnValue(slow.response);
    const next = vi.fn().mockResolvedValue({ ...wallet, club: '2', rights: [] });
    const { result, rerender } = renderHook(({ req, url }) => useRewards<Wallet>(req, url), {
      initialProps: { req: first, url: '/one' },
    });
    rerender({ req: next, url: '/two' });
    expect(result.current.data).toBeUndefined();
    await waitFor(() => expect(result.current.data?.club).toBe('2'));
    await act(async () => slow.fulfill(wallet));
    expect(first.mock.calls[0][1].signal.aborted).toBe(true);
    expect(result.current.data?.rights).toEqual([]);
  });
  it('cancels late inspection and a duplicate click when the account changes', async () => {
    const slow = waiting<{ status: string }>();
    const first = vi.fn().mockResolvedValueOnce(wallet).mockReturnValueOnce(slow.response);
    const next = vi.fn().mockResolvedValue({ ...wallet, rights: [] });
    const { result, rerender } = renderHook((api: Api) => useRewards<Wallet>(api, '/same'), {
      initialProps: first,
    });
    await waitFor(() => expect(result.current.data?.rights).toHaveLength(1));
    let pending!: ReturnType<typeof result.current.send>;
    act(() => {
      pending = result.current.send({ action: 'inspect' }, false);
    });
    await act(async () => expect(await result.current.send({ action: 'inspect' }, false)).toBeUndefined());
    expect(first).toHaveBeenCalledTimes(2);
    rerender(next);
    await act(async () => {
      slow.fulfill({ status: 'inspect' });
      expect(await pending).toBeUndefined();
    });
    expect(result.current.data?.rights).toEqual([]);
  });
  it.each([
    ['none', 'Проверьте код заново', false],
    ['unrelated', 'Проверьте код заново', false],
    ['current', 'Начаты ранее', true],
    ['receipt', 'Сверьте квитанцию', false],
  ] as const)(
    'uses the exact refreshed case after an uncertain begin (%s)',
    async (scenario, hint, queued) => {
      const fresh = {
        ...office,
        permissions: ['issue'],
        cases:
          scenario === 'none'
            ? []
            : [
                {
                  right: {
                    ...right,
                    id: scenario === 'unrelated' ? 'elsewhere' : right.id,
                    state: scenario === 'receipt' ? 'DELIVERED' : 'HANDOFF',
                    receipt: scenario === 'receipt' ? 'done' : undefined,
                  },
                },
              ],
      };
      const req = vi
        .fn()
        .mockResolvedValueOnce(office)
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce(fresh);
      const { result } = renderHook(() => useRewards<Office>(req, '/work'));
      await waitFor(() => expect(result.current.data).toBeTruthy());
      await act(async () => {
        expect(
          await result.current.send({
            action: 'begin',
            id: right.id,
            revision: 1,
          }),
        ).toBeUndefined();
      });
      expect(result.current.message).toContain('Ничего не передавайте.');
      expect(result.current.message).toContain(hint);
      expect(result.current.message.includes('Начаты ранее')).toBe(queued);
      expect(req.mock.calls.filter(([, opts]) => opts.method === 'POST')).toHaveLength(1);
    },
  );
  it('invalidates an in-flight start and allows a manual retry after a silent reconnection', async () => {
    const delayed = waiting<{ status: string }>();
    const api = vi
      .fn()
      .mockResolvedValueOnce(office)
      .mockReturnValueOnce(delayed.response)
      .mockResolvedValueOnce(office);
    const disarm = vi.fn();
    const { result } = renderHook(() => useRewards<Office>(api, '/issue', disarm));
    await waitFor(() => expect(result.current.data).toBe(office));
    let post!: Promise<unknown>;
    act(() => {
      post = result.current.send({ action: 'begin', id: right.id, revision: right.revision });
    });
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(result.current.message).toContain('Пока не передавайте');
    expect(result.current.data).toBeUndefined();
    expect(disarm).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[1][1].signal.aborted).toBe(true);
    await act(async () => {
      await result.current.read();
      delayed.fulfill({ status: 'HANDOFF' });
      expect(await post).toBeUndefined();
    });
    expect(result.current.data).toBe(office);
    expect(result.current.message).toBe('');
    expect(api.mock.calls.filter(([, opts]) => opts.method === 'POST')).toHaveLength(1);
  });
  it('keeps the same command key after a lost response and re-reads the wallet first', async () => {
    const req = vi
      .fn()
      .mockResolvedValueOnce(wallet)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(wallet)
      .mockResolvedValueOnce({ status: 'CHOSEN' })
      .mockResolvedValueOnce(wallet);
    const { result } = renderHook(() => useRewards<Wallet>(req, '/here'));
    await waitFor(() => expect(result.current.data).toBeTruthy());
    const command = { action: 'choose', id: 'one', revision: 1, option: 1 };
    await act(async () => {
      await result.current.send(command);
    });
    expect(result.current.message).toContain('Данные обновлены');
    expect(req.mock.calls[2][1].method).toBeUndefined();
    await act(async () => {
      await result.current.send(command);
    });
    expect(req.mock.calls[1][1].data).toEqual(req.mock.calls[3][1].data);
    expect(crypto.randomUUID).toHaveBeenCalledTimes(1);
  });
  it('purges a snapshot immediately after access is revoked', async () => {
    const req = vi
      .fn()
      .mockResolvedValueOnce(wallet)
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 404 } });
    const { result } = renderHook(() => useRewards<Wallet>(req, '/here'));
    await waitFor(() => expect(result.current.data).toBeTruthy());
    await act(async () => {
      await result.current.read();
    });
    expect(result.current.message).toContain('Нет доступа');
    expect(result.current.accessDenied).toBe(true);
    expect(result.current.data).toBeUndefined();
  });
});

describe('Reward report scope', () => {
  it.each([
    [0, 0, 'Посещений за период нет'],
    [5, 5, '1 визит на гостя'],
    [4, 2, '2 визита на гостя'],
    [20, 4, '5 визитов на гостя'],
    [7, 5, '1,4 визита на гостя'],
    [11, 1, '11 визитов на гостя'],
    [21, 1, '21 визит на гостя'],
    [1001, 1000, '1 визит на гостя'],
  ] as const)(
    'formats %s visits over %s people without changing the denominator',
    (visits, people, label) => {
      expect(visitsPerGuest(visits, people)).toBe(label);
    },
  );

  const report = {
    start: '2026-12-30',
    end: '2027-01-01',
    zone,
    more: true,
    total: 51,
    entries: [
      {
        seq: '2',
        fact: now,
        recorded: now,
        date: '2027-01-01',
        operation: 'finish',
        guest: 'Лев',
        reason: '',
      },
    ],
  };
  it.each([401, 403, 404, 503])(
    'distinguishes revoked access from a temporary error on page two (%i)',
    async (code) => {
      const onDenied = vi.fn();
      const api = vi
        .fn()
        .mockResolvedValueOnce(report)
        .mockRejectedValueOnce({
          isAxiosError: true,
          response: { status: code },
        })
        .mockResolvedValueOnce({
          ...report,
          more: false,
          entries: [{ ...report.entries[0], seq: '1', guest: 'Света' }],
        });
      render(<RewardReport initial="journal" api={api} data={office} url="/here" onDenied={onDenied} />);
      await screen.findByText('Лев');
      const more = screen.getByRole('button', { name: 'Ещё операции' });
      fireEvent.click(more);
      if (code === 503) {
        await screen.findByText(/Продолжение не загрузилось/);
        expect(screen.getByText('Лев')).toBeTruthy();
        expect(onDenied).not.toHaveBeenCalled();
        fireEvent.click(more);
        await screen.findByText('Света');
        expect(screen.getAllByText('Лев')).toHaveLength(1);
        expect(api.mock.calls[1][1].data.before).toBe(2);
        expect(api.mock.calls[2][1].data).toEqual(api.mock.calls[1][1].data);
        expect(screen.queryByText('Ещё операции')).toBeNull();
      } else {
        await waitFor(() => expect(onDenied).toHaveBeenCalledTimes(1));
        expect(screen.queryByText('Лев')).toBeNull();
      }
    },
  );
  it.each([1, 0])(
    'shows the current number of reservations (%i) independently of availability',
    async (reserved) => {
      const offer = {
        ...gift,
        lines: [{ ...finite, free: 0, reserved, original: 1, delivered: 1 - reserved }, gift.lines![1]],
      };
      desk(vi.fn().mockResolvedValue({ ...wallet, offers: [offer], rights: [] }));
      await openGift();
      await screen.findByText(
        'Первоначальный тираж ' + terms.items[0].quantity + ' · свободно 0 · сейчас в резерве ' + reserved,
      );
    },
  );
  it('distinguishes a closed window from an exhausted guarantee for late admission records', async () => {
    const one = { ...gift, left: 1, terms: { ...terms, items: terms.items.slice(0, 1), guarantee: 1 } };
    const ready = { ...wallet, offers: [one], rights: [] };
    const ended = { ...ready, offers: [{ ...one, closed: true, left: 0 }] };
    const api = vi
      .fn()
      .mockResolvedValueOnce(ready)
      .mockResolvedValueOnce(ended)
      .mockResolvedValue({ ...ended, rights: wallet.rights });
    desk(api);
    await openGift();
    expect(screen.getByText(/Один подарок/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Обновить награды' }));
    await screen.findByText('Период накопления завершён');
    expect(screen.getByText(/фактическое время входа/)).toBeTruthy();
    expect(
      screen.queryByText(/Один подарок|больше не выдаются|уже распределены|Период задания завершён/),
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Мои награды' }));
    fireEvent.click(screen.getByRole('button', { name: 'Обновить награды' }));
    await openGift();
    expect(await screen.findByText('Подарок закреплён за вами')).toBeTruthy();
  });
  it('never offers an exhausted guarantee before participation', async () => {
    const exhausted = {
      ...gift,
      left: 0,
      terms: {
        ...terms,
        description: 'Обещание из витрины',
        guarantee: 1,
        items: terms.items.slice(0, 1),
      },
    };
    desk(vi.fn().mockResolvedValue({ ...wallet, offers: [exhausted], rights: [] }));
    await openGift();
    await screen.findByText('Все подарки уже распределены');
    expect(screen.getByText(/Новых подарков по этой гарантии нет/)).toBeTruthy();
    expect(screen.queryByText(/Обещание из витрины|подарок обеспечен|обеспечен тому/i)).toBeNull();
  });
});

describe('Разрешение на физическую передачу', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const until = '2027-01-01T02:40:00Z';
  function Shift({
    checked,
    limit = until,
    restored = false,
    kind,
    send = async () => undefined,
  }: {
    checked: ReadMoment;
    limit?: string;
    restored?: boolean;
    kind?: Ticket['kind'];
    send?: Channel<Office>['send'];
  }) {
    const [page, setPage] = useState<CounterPage>({
      current: right.id,
      firstRevision: restored ? undefined : right.revision,
    });
    const data: Office = {
      ...office,
      permissions: ['issue'],
      cases: [
        {
          right: { ...right, item: 0, state: 'HANDOFF', started: now },
          guest: 'Гость',
          reward: 'Программа',
          option: 'Шарф',
          place: 'Стойка',
          instruction: 'Сверьте выбор',
          kind,
          handoffUntil: limit,
        },
      ],
    };
    return (
      <Counter
        club="Полюс"
        page={page}
        setPage={setPage}
        review={false}
        store={{
          data,
          checked,
          pending: false,
          accessDenied: false,
          message: '',
          say: vi.fn(),
          send,
          read: vi.fn(),
        }}
      />
    );
  }
  it.each(['aborted', 'late'] as const)(
    'keeps the suspended case across an %s begin response',
    async (status) => {
      const slow = waiting<Outcome | undefined>();
      const send = vi.fn().mockReturnValue(slow.response);
      let current: CounterPage = {
        match: {
          status: 'inspect',
          check: 'inspection',
          case: {
            right,
            guest: 'Гость',
            reward: 'Программа',
            option: 'Шарф',
            place: 'Стойка',
            instruction: 'Сверьте выбор',
          },
        },
      };
      render(
        <Counter
          club="Полюс"
          page={current}
          setPage={(next) => {
            current = typeof next === 'function' ? next(current) : next;
          }}
          review={false}
          store={{
            data: { ...office, permissions: ['issue'] },
            checked: readMoment(),
            pending: false,
            accessDenied: false,
            message: '',
            say: vi.fn(),
            send,
            read: vi.fn(),
          }}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Начать передачу' }));
      expect(send).toHaveBeenCalledTimes(1);
      // A lifecycle event removed the check before its handler resumed.
      current = { current: right.id };
      await act(async () => {
        slow.fulfill(status === 'late' ? { status: 'HANDOFF', id: right.id, revision: 2 } : undefined);
      });
      expect(current).toEqual({ current: right.id });
    },
  );
  it('alerts the hosting cabinet before the season editor unmounts an active case on denial', async () => {
    const reportDesk = vi.fn();
    const tracking = {
      reportDesk,
      reportDirty: vi.fn(),
      reportPending: vi.fn(),
      pending: false,
      canLeave: () => true,
    };
    let entered = false;
    const api = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/loyalty')) return {};
      if (url.endsWith('/passport')) {
        if (entered) throw { isAxiosError: true, response: { status: 404 } };
        entered = true;
        return { version: 1, now, drafts: {}, live: {}, rewards: true, calendar: [], paused: false };
      }
      expect(url).toMatch(/\/passport\/rewards$/);
      return {
        ...office,
        permissions: ['manage', 'issue'],
        cases: [
          {
            right: { ...right, item: 0, state: 'HANDOFF', started: now },
            guest: 'Гость',
            reward: 'Программа',
            option: 'Шарф',
            place: 'Стойка',
            instruction: 'Сверьте вариант',
            handoffUntil: until,
          },
        ],
      };
    });
    vi.spyOn(guestTransport, 'guestApi').mockReturnValue(api);
    render(
      <TelegramProvider>
        <ClubGuestProgramStaff
          season
          clubId="1"
          credential="local"
          permissions={['loyalty.manage']}
          music={tracking}
        />
      </TelegramProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Паспорт сезона' }));
    fireEvent.click(await screen.findByText('Награды клуба'));
    fireEvent.click(await screen.findByText('Выдача наград'));
    fireEvent.click(await screen.findByText('Шарф'));
    await screen.findByText('Не передал или не уверен — на сверку');
    expect(reportDesk).toHaveBeenLastCalledWith('issuing');
    reportDesk.mockClear();
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(reportDesk).toHaveBeenCalledWith('stopped'));
    expect(reportDesk.mock.calls[0][0]).toBe('stopped');
    expect(screen.queryByText('Шарф')).toBeNull();
    expect(screen.queryByText('Уже передал — подтвердить')).toBeNull();
  });
  it('leaves only a generic return action if issue access is removed', () => {
    const leave = vi.fn();
    render(<StoppedCounter leave={leave} />);
    expect(screen.getByRole('alert').textContent).toContain('оставьте его на стойке');
    expect(screen.getByRole('alert').textContent).toContain('управляющему');
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'В рабочий кабинет' }));
    expect(leave).toHaveBeenCalledOnce();
  });
  it.each(['partial', 'denied'])(
    'stops the same issue flow from the season editor on %s loss of access',
    async (mode) => {
      const leave = vi.fn();
      const api = vi.fn().mockResolvedValueOnce({
        ...office,
        permissions: ['manage', 'issue'],
        cases: [
          {
            right: { ...right, item: 0, state: 'HANDOFF', started: now },
            guest: 'Гость',
            reward: 'Программа',
            option: 'Шарф',
            place: 'Стойка',
            instruction: 'Сверьте выбор',
            handoffUntil: until,
          },
        ],
      });
      if (mode === 'partial') api.mockResolvedValueOnce(office);
      else api.mockRejectedValueOnce({ isAxiosError: true, response: { status: 403 } });
      vi.spyOn(guestTransport, 'guestApi').mockReturnValue(api);
      render(
        <TelegramProvider>
          <RewardOffice credential="studio" clubId="1" close={leave} />
        </TelegramProvider>,
      );
      fireEvent.click(await screen.findByText('Выдача наград'));
      fireEvent.click(await screen.findByText('Шарф'));
      await screen.findByText('Не передал или не уверен — на сверку');
      fireEvent.click(screen.getByRole('button', { name: 'Обновить награды' }));
      await screen.findByText('Нет доступа к выдаче');
      expect(screen.queryByText('Шарф')).toBeNull();
      expect(screen.getAllByRole('button')).toHaveLength(1);
      fireEvent.click(screen.getByRole('button', { name: 'К паспорту' }));
      expect(leave).toHaveBeenCalledOnce();
      expect(api).toHaveBeenCalledTimes(2);
    },
  );
  const allowed = () => screen.queryByText('Можно передать подарок');
  it.each([
    ['gift', 'Не передал', 'Уже передал'],
    ['product', 'Не передал', 'Уже передал'],
    ['service', 'Не оказал', 'Уже оказал'],
    ['privilege', 'Не предоставил', 'Уже предоставил'],
    ['invitation', 'Не выдал', 'Уже выдал'],
  ] as const)('restores %s with a safe primary action, never a new grant', async (kind, absent, done) => {
    const send = vi.fn();
    render(<Shift checked={readMoment()} restored kind={kind} send={send} />);
    expect(allowed()).toBeNull();
    const hold = screen.getByRole('button', { name: absent + ' или не уверен — на сверку' });
    const confirm = screen.getByRole('button', { name: done + ' — подтвердить' });
    expect(hold.classList.contains('gc-primary')).toBe(true);
    expect(confirm.classList.contains('gc-secondary')).toBe(true);
    expect(screen.queryByText('Передачи не было')).toBeNull();
    if (kind === 'gift') expect(screen.getByText(/оставьте его на стойке/)).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(hold);
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ action: 'uncertain', id: right.id, revision: right.revision });
  });
  it('confirms an already completed handoff only on explicit action', async () => {
    const send = vi.fn();
    render(<Shift checked={readMoment()} restored send={send} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Уже передал — подтвердить' }));
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ action: 'finish', id: right.id, revision: right.revision });
  });
  it('invalidates a late read across a suspended window and requires a new check', async () => {
    const slow = waiting<Office>(),
      fresh = waiting<Office>();
    const api = vi
      .fn()
      .mockResolvedValueOnce(office)
      .mockReturnValueOnce(slow.response)
      .mockReturnValueOnce(fresh.response);
    const disarm = vi.fn();
    const { result } = renderHook(() => useRewards<Office>(api, '/work', disarm));
    await waitFor(() => expect(result.current.data).toBe(office));
    let request!: Promise<void>;
    act(() => {
      request = result.current.read(true);
    });
    act(() => {
      document.dispatchEvent(new Event('freeze'));
    });
    expect(result.current.data).toBeUndefined();
    expect(api.mock.calls[1][1].signal.aborted).toBe(true);
    expect(disarm).toHaveBeenCalled();
    await act(async () => {
      await result.current.read();
      await result.current.send({ action: 'finish', id: right.id, revision: right.revision });
    });
    expect(api).toHaveBeenCalledTimes(2);
    act(() => {
      document.dispatchEvent(new Event('resume'));
    });
    const revoked: Office = { ...office, permissions: [] };
    await act(async () => {
      fresh.fulfill(revoked);
    });
    await act(async () => {
      slow.fulfill(office);
      await request;
    });
    expect(api).toHaveBeenCalledTimes(3);
    expect(result.current.data).toBe(revoked);
  });
  it('holds approval while the native client is inactive, including overlapping signals', async () => {
    const handlers = new Map<string, () => void>();
    const onEvent = (event: string, cb: () => void) => handlers.set(event, cb);
    const offEvent = (event: string, cb: () => void) => {
      if (handlers.get(event) === cb) handlers.delete(event);
    };
    vi.stubGlobal('Telegram', { WebApp: { isActive: true, onEvent, offEvent } });
    const fresh = waiting<Office>();
    const api = vi.fn().mockResolvedValueOnce(office).mockReturnValueOnce(fresh.response);
    const disarm = vi.fn();
    const { result, unmount } = renderHook(() => useRewards<Office>(api, '/counter', disarm));
    await waitFor(() => expect(result.current.data).toBe(office));
    act(() => {
      handlers.get('deactivated')!();
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(result.current.data).toBeUndefined();
    act(() => {
      handlers.get('activated')!();
    });
    expect(api).toHaveBeenCalledTimes(1);
    act(() => {
      window.dispatchEvent(new Event('pageshow'));
    });
    expect(api).toHaveBeenCalledTimes(2);
    expect(result.current.data).toBeUndefined();
    await act(async () => {
      fresh.fulfill(office);
    });
    expect(result.current.data).toBe(office);
    unmount();
    expect(handlers.size).toBe(0);
  });
  it('waits for a slow GET rather than cancelling it on the next automatic tick', async () => {
    const slow = waiting<Office>();
    const next = { ...office, permissions: [] };
    const api = vi.fn().mockResolvedValueOnce(office).mockReturnValueOnce(slow.response);
    const { result } = renderHook(() => useRewards<Office>(api, '/office'));
    await waitFor(() => expect(result.current.data).toBe(office));
    let request!: Promise<void>;
    await act(async () => {
      request = result.current.read(true);
      await result.current.read(true);
    });
    expect(api).toHaveBeenCalledTimes(2);
    expect(api.mock.calls[1][1].signal.aborted).toBe(false);
    await act(async () => {
      slow.fulfill(next);
      await request;
    });
    expect(result.current.data).toBe(next);
  });
  it('takes the earlier server deadline and allows for transit without relying on the wall clock zone', () => {
    vi.useFakeTimers({ toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout'] });
    const checked = readMoment();
    act(() => vi.advanceTimersByTime(350));
    render(<Shift checked={checked} limit="2027-01-01T02:30:01Z" />);
    expect(allowed()).toBeTruthy();
    act(() => vi.advanceTimersByTime(650));
    expect(allowed()).toBeNull();
    expect(screen.getByText(/Пока не передавайте/)).toBeTruthy();
    expect(screen.queryByText('Подарок вручён')).toBeNull();
  });
  it('refreshes a current case while online, then disarms it per case after a missed check', () => {
    vi.useFakeTimers({ toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout'] });
    const { rerender } = render(<Shift checked={readMoment()} />);
    act(() => vi.advanceTimersByTime(ISSUE_POLL_MS + 100));
    rerender(<Shift checked={readMoment()} />);
    act(() => vi.advanceTimersByTime(ISSUE_POLL_MS * 2 - 1));
    expect(allowed()).toBeTruthy();
    act(() => vi.advanceTimersByTime(1));
    expect(allowed()).toBeNull();
    expect(screen.getByText(/Пока не передавайте/)).toBeTruthy();
    rerender(<Shift checked={readMoment()} />);
    expect(allowed()).toBeNull();
    expect(screen.getByText('Передача уже начата. Нового разрешения нет.')).toBeTruthy();
    expect(screen.queryByText('Подарок вручён')).toBeNull();
  });
  it('does not bridge a timer gap when a delayed read beats the overdue timer without a lifecycle event', () => {
    vi.useFakeTimers({ toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout'] });
    const { rerender } = render(<Shift checked={readMoment()} />);
    act(() => vi.advanceTimersByTime(ISSUE_POLL_MS));
    const checked = readMoment();
    expect(allowed()).toBeTruthy();
    // Move time past the old approval, leaving the watchdog callback suspended.
    vi.setSystemTime(Date.now() + ISSUE_POLL_MS + 500);
    rerender(<Shift checked={checked} />);
    expect(allowed()).toBeNull();
    expect(screen.queryByText('Подарок вручён')).toBeNull();
    expect(screen.getByText('Не передал или не уверен — на сверку')).toBeTruthy();
  });
  it('fails closed on an offline event even before timeout', () => {
    const { rerender } = render(<Shift checked={readMoment()} />);
    expect(allowed()).toBeTruthy();
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.queryByText('Подарок вручён')).toBeNull();
    rerender(<Shift checked={readMoment()} />);
    expect(allowed()).toBeNull();
  });
  it.each(['', 'invalid', now])('does not authorize an unconfirmed or expired deadline %s', (limit) => {
    render(<Shift checked={readMoment()} limit={limit} />);
    expect(screen.getByText(/Пока не передавайте/)).toBeTruthy();
    expect(allowed()).toBeNull();
  });
  it('drops a stale answer before it can show a first grant', () => {
    vi.useFakeTimers({ toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout'] });
    const late = readMoment();
    act(() => vi.advanceTimersByTime(2 * ISSUE_POLL_MS + 100));
    const { rerender } = render(<Shift checked={late} />);
    expect(allowed()).toBeNull();
    rerender(<Shift checked={readMoment()} />);
    expect(allowed()).toBeNull();
  });
});
