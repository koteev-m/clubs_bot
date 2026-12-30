import { afterEach, describe, expect, it, vi } from "vitest";
import { chooseChat } from "./SeasonCard";
import { publicationError } from "./SeasonEditor";
import {
  describe as journey,
  eventTarget,
  nextStep,
  publicationState,
  previewWarning,
  windowEnd,
  type Task,
  type Rule,
  type Night,
} from "./season";
import { printArt } from "./seasonArt";

const receipt = {
  id: "fixture",
  expires: "2026-12-26T00:00:15Z",
  now: "2026-12-26T00:00:00Z",
};
const night: Night = {
  event: "1",
  night: "10",
  date: "2026-12-25",
  title: "Полярис",
  zone: "Europe/Moscow",
  start: "2026-12-25T21:00:00Z",
  end: "2026-12-26T09:00:00Z",
  early: "2026-12-26T00:00:00Z",
};
const step = { count: 1, reward: "badge" as const, label: "Знак", days: 10 };
const rule: Rule = {
  kind: "early",
  name: "Приход",
  description: "",
  art: "dawn",
  period: "range",
  start: "2026-12-25",
  end: "2026-12-28",
  window: 3,
  launch: "1",
  events: ["1"],
  source: "visit",
  steps: [step],
  cutoff: null,
  repeat: false,
};

describe("Паспорт сезона", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it("проверяет именно достижимую ступень и часовой пояс клуба", () => {
    const task = {
      rule,
      next: night,
      boundary: night.early,
      goals: [
        { step, earned: false, missing: 0 },
        { step: { ...step, count: 5 }, earned: false, missing: 1 },
      ],
    } as Task;
    expect(nextStep(task)?.step.count).toBe(1);
    expect(journey(task, false)).toMatch(/26 дек.*03:00 включительно/);
    expect(journey(task, true)).not.toContain("Приходите");
    expect(
      journey({ ...task, goals: task.goals.slice(1) }, false),
    ).not.toContain("Приходите");
  });
  it("закрывает недостижимую публикацию и самостоятельный источник", () => {
    expect(publicationError(rule, [night])).toBe("");
    expect(publicationError({ ...rule, source: "self" }, [night])).toContain(
      "не подключена",
    );
    expect(
      publicationError({ ...rule, steps: [step, { ...step, count: 3 }] }, [
        night,
      ]),
    ).toContain("недостижим");
    expect(publicationError(rule, [night, night])).toContain("календарь");
    expect(
      eventTarget("weekly", [
        night,
        { ...night, date: "2026-12-26" },
        { ...night, date: "2026-12-28" },
      ]),
    ).toBe(2);
  });
  it("ограничивает картинку каталогом, исключает произвольную подпись и сохраняет постер", () => {
    expect(
      printArt({ art: "star", reward: "title", label: "secret-name<script>" }),
    ).not.toMatch(/secret-name|script/);
    expect(
      printArt({ art: "local", reward: "collection", label: "Любое" }),
    ).toContain("Сияние");
    const single = printArt({
      art: "poster",
      reward: "print",
      label: "Полярис",
    });
    expect(single).not.toMatch(/Сияние|ПОСТЕР СЕЗОНА|Полярис/);
    expect(single).toContain("АФИША СОБЫТИЯ");
    expect(
      printArt({ art: "poster", reward: "badge", label: "Сияние" }),
    ).not.toContain("Сияние");
    expect(
      printArt({ art: "dawn", reward: "poster", label: "На разогреве" }),
    ).toContain("На разогреве");
  });
  it("истёкший результат и старый клиент не открывают список выбора", () => {
    const send = vi.fn();
    const finish = vi.fn();
    chooseChat(
      { shareMessage: send, isVersionAtLeast: () => false },
      receipt,
      10,
      finish,
    );
    chooseChat(
      { shareMessage: send, isVersionAtLeast: () => true },
      receipt,
      15000,
      finish,
    );
    expect(send).not.toHaveBeenCalled();
    expect(finish.mock.calls[1][0]).toContain("истекло");
  });
  it("теряет ответ без выдуманного успеха и без повтора отправки", () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const finish = vi.fn();
    chooseChat(
      { shareMessage: send, isVersionAtLeast: () => true },
      receipt,
      0,
      finish,
    );
    vi.advanceTimersByTime(16000);
    send.mock.calls[0][1](true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith(expect.stringContaining("не получен"));
  });
  it.each([true, false])("подтверждение зависит от callback %s", (ok) => {
    const finish = vi.fn();
    chooseChat(
      {
        shareMessage: (id, done) => {
          expect(id).toBe(receipt.id);
          done(ok);
        },
        isVersionAtLeast: () => true,
      },
      receipt,
      0,
      finish,
    );
    expect(finish.mock.calls[0][0].includes("подтвердил отправку")).toBe(ok);
  });
});

it("отличает отменённую дату запуска от запланированной и открытой ночи", () => {
  const state = {
    version: 1,
    paused: false,
    now: "2026-12-25T20:00:00Z",
    live: { early: rule },
    drafts: {},
    calendar: [night],
  };
  expect(publicationState(state)).toBe("По расписанию");
  expect(publicationState({ ...state, now: night.start })).toBe("Действует");
  expect(
    publicationState({
      ...state,
      live: { early: { ...rule, launch: "", events: [] } },
    }),
  ).toBe("Нет дат");
  expect(publicationState({ ...state, calendar: [] })).toBe("Нет дат");
  expect(publicationState({ ...state, paused: true })).toBe("Пауза");
});

it("предупреждает о другом начале для третьей ступени", () => {
  const t = {
    rule: { ...rule, period: "window" },
    next: night,
    goals: [
      { step, earned: false, missing: 0 },
      {
        step: { ...step, count: 3 },
        earned: false,
        missing: 0,
        laterNights: [
          { ...night, date: "2026-12-28", start: "2026-12-28T21:00:00Z" },
        ],
      },
    ],
  } as Task;
  expect(journey(t, false)).toMatch(
    /До следующей ступени в этом круге не успеть.\s*Если первый зачёт 29 дек.*00:00/,
  );
  expect(journey(t, false)).not.toMatch(/Начните|Приходите/);
  expect(journey(t, true)).not.toContain("Если первый зачёт");
});

it("проверяет клуб, вид карточки и название по каталогу, различает безымянные события", () => {
  const sheet = {
    art: "poster",
    reward: "print",
    label: "свободный текст",
    caption: "Полярис",
    design: "v2.pole.print.poster.2",
  } as const;
  expect(printArt(sheet)).toContain("ПОЛЮС · Полярис");
  expect(printArt({ ...sheet, design: "v2.orbit.print.poster.2" })).toContain(
    "ОРБИТА",
  );
  const a = printArt({ ...sheet, caption: "<script>" });
  expect(a).not.toMatch(/script|свободный текст/);
  expect(a).not.toBe(
    printArt({ ...sheet, caption: null, design: "v2.pole.print.poster.3" }),
  );
  expect(printArt({ ...sheet, design: "v2.bad.print.poster.2" })).not.toMatch(
    /Полярис|ПОЛЮС/,
  );
});

it("предупреждает о разрыве календаря только при недостаточном первом окне", () => {
  const days = ["2026-12-29", "2027-01-04", "2027-01-05", "2027-01-06"].map(
    (date, i) => ({
      ...night,
      date,
      start: date + "T00:00:00+03:00",
      night: String(i),
    }),
  );
  const r: Rule = {
    ...rule,
    period: "window",
    start: days[0].date,
    end: days[3].date,
    steps: [step, { ...step, count: 3 }],
  };
  expect(previewWarning(r, days)).toContain("до 8 дн.");
  expect(previewWarning({ ...r, window: 8 }, days)).toBe("");
  expect(previewWarning({ ...r, repeat: true }, days)).toContain(
    "после последней ступени",
  );
});

it("не сокращает окно по подписи рабочей даты при открытии после полуночи", () => {
  const laterNights = [3, 4, 5].map((n) => ({
    ...night,
    date: "2027-01-0" + n,
    night: String(n),
    start: "2027-01-0" + n + "T21:00:00Z",
  }));
  const target = { ...rule, period: "window", end: "2027-01-05" } as Rule;
  const start = { ...night, date: "2026-12-29", start: "2026-12-28T21:00:00Z" };
  const t = {
    rule: target,
    next: start,
    calendar: [start],
    goals: [
      { step, earned: false, missing: 0 },
      { step: { ...step, count: 3 }, earned: false, missing: 0, laterNights },
    ],
  } as Task;
  expect(journey(t, false)).toMatch(
    /4 янв.*по рабочую ночь 5 янв.*начало 6 янв.*00:00/,
  );
  expect(windowEnd(target.end, laterNights)).toMatch(/начало 6 янв/);
});

it("отличает рабочую ночь от календарного срока при раннем входе на следующие сутки", () => {
  const evening = {
    ...night,
    date: "2027-01-05",
    start: "2027-01-05T19:00:00Z",
    end: "2027-01-06T09:00:00Z",
    early: "2027-01-06T00:00:00Z",
  };
  expect(windowEnd(evening.date, [evening])).toMatch(/^рабочую ночь 5 янв/);
  const sameDay = {
    ...evening,
    start: "2027-01-04T21:00:00Z",
    end: "2027-01-05T09:00:00Z",
  };
  expect(windowEnd(sameDay.date, [sameDay])).toMatch(/^5 янв/);
});

it("distinguishes a self mark from admission on the same event only", () => {
  const task = {
    rule,
    next: night,
    boundary: night.early,
    goals: [{ step, missing: 0, earned: false }],
  } as Task;
  const note = (event: string, gameOnly: boolean) =>
    journey(
      task,
      false,
      night.start,
      [],
      [{ event, at: night.start, method: "NFC", gameOnly }],
    );
  expect(note("1", true)).toContain("подтверждённый личный вход");
  expect(note("1", true)).not.toMatch(/приходите/i);
  expect(note("1", false)).toContain("приходите");
  expect(note("2", true)).toContain("приходите");
});

it("retains the explanation for an elapsed early opening and the invitation to the next night", () => {
  const task = {
    rule: { ...rule, kind: "early", source: "visit" },
    revision: 7,
    next: night,
    goals: [{ step, missing: 0, earned: false }],
  } as Task;
  const mark = {
    event: "elsewhere",
    at: night.start,
    method: "NFC",
    gameOnly: true,
    elapsedVisitRevision: 7,
  };
  const shown = journey(task, false, "2020-01-01T00:00:00Z", [], [mark]);
  expect(shown).toContain("ранний вход");
  expect(shown).toContain("Приходите");
  expect(
    journey({ ...task, next: null }, false, night.start, [], [mark]),
  ).toContain("ранний вход");
  expect(
    journey(
      task,
      false,
      night.start,
      [],
      [{ ...mark, elapsedVisitRevision: 6 }],
    ),
  ).not.toContain("ранний вход");
});

it("explains a game mark even if a personal goal is unreachable or starts later", () => {
  const mark = {
    event: "1",
    at: night.start,
    method: "SCREEN",
    gameOnly: true,
    visitRevisions: [9],
  };
  const task = {
    rule: { ...rule, kind: "count" },
    revision: 9,
    next: night,
    goals: [{ step: { ...step, count: 2 }, missing: 1, earned: false }],
  } as Task;
  const missed = journey(task, false, night.start, [], [mark]);
  expect(missed).toContain("подтверждённый личный вход");
  expect(missed).toContain("В этом периоде уже не успеть");
  expect(missed).not.toContain("приходите");
  const later = {
    ...task,
    goals: [{ step, missing: 0, earned: false }],
    next: { ...night, event: "2", start: "2026-12-27T21:00:00Z" },
  };
  const forecast = journey(later, false, night.start, [], [mark]);
  expect(forecast).toContain("подтверждённый личный вход");
  expect(forecast).toContain("Приходите");
  expect(
    journey(later, false, night.start, [], [{ ...mark, gameOnly: false }]),
  ).not.toContain("Игровая");
  expect(
    journey({ ...task, revision: 8 }, false, night.start, [], [mark]),
  ).not.toContain("Игровая");
});
