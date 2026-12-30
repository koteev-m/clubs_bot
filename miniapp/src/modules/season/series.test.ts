import { describe, expect, it } from "vitest";
import { publicationError } from "./SeasonEditor";
import {
  condition,
  describe as hint,
  firstSeries,
  previewWarning,
  seriesDays,
  seriesExample,
  seriesVisits,
  type Night,
  type Rule,
  type Task,
} from "./season";

const dates = ["2026-12-30", "2027-01-01", "2027-01-02"].map(
  (date, i): Night => ({
    event: String(i),
    night: "n" + i,
    date,
    title: ["Импульс", "Полярис", "Рассвет"][i],
    zone: "Europe/Moscow",
    start: date + "T00:00:00+03:00",
    end: date + "T12:00:00+03:00",
    early: null,
  }),
);
const rule: Rule = {
  kind: "series",
  name: "Серия открытий",
  description: "",
  art: "local",
  period: "rolling",
  start: dates[0].date,
  end: dates[2].date,
  window: 2,
  launch: dates[0].event,
  events: dates.map((n) => n.event),
  cutoff: null,
  source: "visit",
  repeat: false,
  steps: [{ count: 2, label: "Знакомое лицо", reward: "badge", days: 14 }],
};
const task: Task = {
  rule,
  next: dates[1],
  score: 0,
  best: 0,
  revision: 3,
  cycle: 1,
  goals: [
    {
      step: rule.steps[0],
      earned: false,
      missing: 0,
      seriesEvents: ["1", "2"],
    },
  ],
  calendar: dates,
  collected: [],
  until: rule.end,
  boundary: null,
  carried: false,
  total: dates.length,
  lateVisit: null,
  lateLimit: null,
  lateZone: null,
  posterPossible: false,
};
describe("Без пропусков", () => {
  it("проверяет только последовательные ночи в выбранном периоде", () => {
    expect(firstSeries(rule, dates)).toEqual(dates.slice(1));
    expect(publicationError(rule, dates)).toBe("");
    expect(publicationError(rule, dates.slice(0, 2))).toContain("подряд");
    expect(
      publicationError({ ...rule, period: "range" }, dates.slice(0, 2)),
    ).toBe("");
    expect(publicationError({ ...rule, window: 0 }, dates)).toContain("366");
    expect(publicationError({ ...rule, window: 2.5 }, dates)).toContain("366");
    expect(publicationError({ ...rule, kind: "pick" }, dates)).not.toBe("");
    expect(publicationError({ ...rule, source: "either" }, dates)).not.toBe("");
    expect(firstSeries({ ...rule, window: 3 }, dates)).toEqual(
      dates.slice(0, 2),
    );
    // Calendar order is defined by openings. A nonadjacent business date cannot bypass the middle event.
    expect(firstSeries(rule, [dates[1], dates[0], dates[2]])).toEqual([]);
  });

  it("даёт владельцу разные прогнозы без рекомендации пропускать визит", () => {
    expect(previewWarning({ ...rule, period: "window" }, dates)).toMatch(
      /30 дек.*31 дек/,
    );
    expect(previewWarning(rule, dates)).toBe("");
    expect(seriesExample(rule, dates)).toMatch(/1 янв.*2 янв.*30 дек/s);
    expect(seriesExample(rule, dates)).not.toContain("..");
    expect(seriesExample(rule, dates)).not.toMatch(/пропустите|не приходите/i);
    expect(seriesExample({ ...rule, period: "window" }, dates)).toBe("");
    expect(condition(rule)).toContain("Личный вход");
    expect(condition(rule)).toContain("любая серия за 2 дня");
    expect(condition({ ...rule, period: "window" })).not.toContain(
      "любая серия",
    );
    expect([1, 2, 5, 11, 22].map(seriesDays)).toEqual([
      "1 день",
      "2 дня",
      "5 дней",
      "11 дней",
      "22 дня",
    ]);
    expect([1, 2, 15, 21].map(seriesVisits)).toEqual([
      "1 вход",
      "2 входа",
      "15 входов",
      "21 вход",
    ]);
  });

  it("показывает только нужные события из ответа сервера и не направляет отметившегося к входу", () => {
    const game = {
      event: "0",
      method: "SCREEN",
      at: dates[0].start,
      gameOnly: true,
      visitRevisions: [3],
    };
    const text = hint(task, false, dates[0].start, [], [game]);
    expect(text).toMatch(
      /Игровая отметка сохранена.*подтверждённый личный вход/,
    );
    expect(text).toContain("1 янв. 2027 г., 00:00 · Полярис");
    expect(text).toContain("2 янв. 2027 г., 00:00 · Рассвет");
    expect(text).not.toMatch(/Импульс|31 дек|приходите|касс/i);
    expect(hint({ ...task, best: 1 }, false)).toMatch(
      /Новая попытка.*прошлые входы сохранены/,
    );
    expect(hint(task, true)).not.toMatch(/Полярис|Рассвет/);
    const ongoing = {
      ...task,
      score: 1,
      best: 1,
      next: dates[2],
      goals: [{ ...task.goals[0], seriesEvents: ["2"] }],
    };
    expect(hint(ongoing, false)).toContain("Рассвет");
    expect(hint(ongoing, false)).not.toContain("Полярис");
    const closed = {
      ...task,
      next: null,
      goals: [{ ...task.goals[0], missing: 1, seriesEvents: [] }],
    };
    expect(hint(closed, false)).toContain("не успеть");
    expect(
      hint(
        {
          ...closed,
          goals: [{ ...closed.goals[0], earned: true, missing: 0 }],
        },
        false,
      ),
    ).toBe("Задание выполнено");
  });

  it("считает по рабочим датам, а приглашает по часам открытия клуба", () => {
    const local = dates.map((n) => ({
      ...n,
      date: new Date(Date.parse(n.date) - 86400000).toISOString().slice(0, 10),
    }));
    expect(firstSeries(rule, local)).toEqual(local.slice(1));
    expect(hint({ ...task, calendar: local }, false)).toContain(
      "2 янв. 2027 г., 00:00",
    );
  });
});
