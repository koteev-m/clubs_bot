export const templates = {
  count: "Свой человек",
  all: "Главный тусовщик",
  early: "На разогреве",
  weekly: "В ритме клуба",
  pick: "Коллекционер",
  series: "Без пропусков",
  before: "Отметься до…",
};
export const prizes = {
  badge: "Знак",
  title: "Личный титул",
  poster: "Афиша",
  print: "Афиша события",
  collection: "Постер сезона",
};
export const designs = {
  star: "Звезда",
  local: "Винил",
  dawn: "Рассвет",
  poster: "Сияние",
};
export type Kind = keyof typeof templates;
export type Art = keyof typeof designs;
export type Step = {
  count: number;
  label: string;
  reward: "badge" | "title" | "poster";
  days: number | null;
};
export type Rule = {
  kind: Kind;
  name: string;
  description: string;
  art: Art;
  period: "month" | "range" | "window" | "rolling";
  start: string;
  end: string;
  window: number;
  launch: string;
  events: string[];
  cutoff: string | null;
  source: "visit" | "self" | "either";
  repeat: boolean;
  steps: Step[];
};
export type Night = {
  event: string;
  night: string;
  date: string;
  title: string;
  zone: string;
  start: string;
  end: string;
  early: string | null;
};
export type Goal = {
  step: Step;
  earned: boolean;
  missing: number;
  laterNights?: Night[];
  seriesEvents?: string[];
};
export type Task = {
  rule: Rule;
  revision: number;
  score: number;
  best: number;
  lateVisit: string | null;
  lateLimit: string | null;
  lateZone: string | null;
  cycle: number;
  next: Night | null;
  boundary: string | null;
  until: string;
  goals: Goal[];
  carried: boolean;
  collected: Night[];
  total: number;
  calendar: Night[];
  posterPossible: boolean;
};
export type Award = {
  design?: string | null;
  caption?: string | null;
  key: string;
  label: string;
  reward: keyof typeof prizes;
  art: Art;
  earned: string;
  expires: string | null;
  zone: string;
};
export type Way = {
  method: "NFC" | "SCREEN";
  name: string;
  events: string[];
  windows?: Record<string, [string, string]>;
  open: boolean;
  until?: string;
  current?: string;
};
export type Passport = {
  rewards?: boolean;
  community?: boolean;
  ways?: Way[];
  gameNights?: number;
  marks?: {
    event: string;
    at: string;
    method: string;
    gameOnly?: boolean;
    elapsedVisitRevision?: number | null;
    visitRevisions?: number[];
  }[];
  now: string;
  sharing: boolean;
  paused: boolean;
  tasks: Task[];
  awards: Award[];
};
export type Studio = {
  rewards?: boolean;
  rollingSeries?: boolean;
  community?: "OFF" | "LOCAL";
  stations?: import("./StationEditor").Stations;
  now: string;
  version: number;
  paused: boolean;
  calendar: Night[];
  live: Partial<Record<Kind, Rule>>;
  drafts: Partial<Record<Kind, Rule>>;
};
export function dateLabel(date: string) {
  return date
    ? new Date(date + "T00:00:00Z").toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      })
    : "—";
}
export function clock(time: string, zone: string) {
  return new Date(time).toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: zone,
  });
}
export function moment(time: string, zone: string) {
  return (
    new Date(time).toLocaleDateString("ru-RU", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: zone,
    }) +
    ", " +
    clock(time, zone)
  );
}
export const conditions: Record<Kind, string> = {
  count: "Личный вход в разные ночи",
  all: "Личный вход на каждую выбранную вечеринку",
  early: "Ранний личный вход",
  weekly: "Личный вход хотя бы раз в каждую выбранную неделю",
  pick: "Посетите любые события из коллекции",
  series: "Личный вход в выбранные ночи подряд",
  before: "Самостоятельная отметка",
};
export const condition = (rule: Rule) =>
  rule.period === "rolling"
    ? "Личный вход в выбранные ночи подряд. Подойдёт любая серия за " +
      seriesDays(rule.window)
    : rule.source === "either"
      ? "Личный вход или самостоятельная отметка"
      : conditions[rule.kind];
function counted(n: number, words: [string, string, string]) {
  const last = n % 10;
  const plural = n % 100 >= 11 && n % 100 <= 14;
  const word = plural
    ? words[2]
    : last === 1
      ? words[0]
      : last >= 2 && last <= 4
        ? words[1]
        : words[2];
  return n + " " + word;
}
export function seriesDays(n: number) {
  return counted(n, ["день", "дня", "дней"]);
}
export function seriesVisits(n: number) {
  return counted(n, ["вход", "входа", "входов"]);
}

// The owner previews a fresh selection. Personal eligibility is calculated
// by the server, including misses, corrections and earlier editions.
export function firstSeries(rule: Rule, dates: Night[]) {
  const target = rule.steps.at(-1)?.count;
  if (!target || !Number.isInteger(target) || target < 1) return [];
  const days = dates.map((night) => Date.parse(night.date) / 86400000);
  for (let i = 0; i + target <= dates.length; i++) {
    const group = days.slice(i, i + target);
    if (Math.max(...group) - Math.min(...group) < rule.window)
      return dates.slice(i, i + target);
  }
  return [];
}

export function seriesExample(rule: Rule, dates: Night[]) {
  if (rule.period !== "rolling") return "";
  const sequence = firstSeries(rule, dates);
  if (!sequence.length) return "";
  const sequenceText =
    sequence.length <= 3
      ? sequence.map((n) => dateLabel(n.date)).join(" → ")
      : dateLabel(sequence[0].date) +
        " — " +
        dateLabel(sequence[sequence.length - 1].date);
  const earlier =
    sequence[0].event !== dates[0].event
      ? "\nВход " + dateLabel(dates[0].date) + " не помешает собрать эту серию."
      : "";
  const prize = rule.steps[rule.steps.length - 1].label;
  return "«" + prize + "»\nРабочие даты · " + sequenceText + earlier;
}

function seriesPlan(task: Task, step: Goal) {
  const events = step.seriesEvents ?? [];
  const nights = new Map(task.calendar.map((n) => [n.event, n]));
  const result = events
    .map((key) => nights.get(key))
    .filter((n): n is Night => !!n);
  if (!result.length || result.length !== events.length) return "";
  const lead = task.score
    ? "Продолжение серии"
    : task.best
      ? "Новая попытка · прошлые входы сохранены"
      : task.cycle > 1
        ? "Новый круг"
        : "Ближайшая серия";
  const detail = result
    .slice(0, 2)
    .map((n) => moment(n.start, n.zone) + " · " + (n.title || "Ночь клуба"));
  if (result.length > 2) detail.push("Остальные даты — в календаре задания.");
  return [lead, ...detail].join("\n");
}

export function weekKey(day: string) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}
export function eventTarget(kind: Kind, dates: Night[]) {
  return kind === "weekly"
    ? new Set(dates.map((d) => weekKey(d.date))).size
    : dates.length;
}
export function publicationState({ live, paused, calendar, now }: Studio) {
  if (paused) return "Пауза";
  const published = Object.values(live);
  if (!published.length) return "Выключен";
  const scheduled = published.filter(
    (r): r is Rule =>
      !!r?.launch && calendar.some((d) => r.events.includes(d.event)),
  );
  if (!scheduled.length) return "Нет дат";
  const active = scheduled.some((rule) => {
    const launch = calendar.find((n) => n.event === rule.launch);
    return !launch || Date.parse(launch.start) <= Date.parse(now);
  });
  return active ? "Действует" : "По расписанию";
}
export function nextStep(task: Task) {
  return task.goals.find((goal) => !goal.earned && !goal.missing);
}
export function stationWindow(night: Night, ways?: Way[]) {
  return ways
    ?.filter((p) => p.events.includes(night.event))
    .map((p) => {
      const [open, close] = p.windows?.[night.event] ?? [
        night.start,
        night.end,
      ];
      return { open, close };
    })
    .sort(
      (a, b) =>
        Date.parse(a.open) - Date.parse(b.open) ||
        Date.parse(b.close) - Date.parse(a.close),
    )[0];
}
export function describe(
  task: Task,
  paused: boolean,
  now?: string,
  ways?: Way[],
  marks?: Passport["marks"],
) {
  const next = nextStep(task);
  if (task.goals.every((goal) => goal.earned)) return "Задание выполнено";
  const requiresEarly =
    !paused &&
    task.rule.kind === "early" &&
    task.rule.source === "visit" &&
    marks?.some(
      (m) =>
        m.gameOnly &&
        m.elapsedVisitRevision != null &&
        m.elapsedVisitRevision === task.revision,
    );
  const personal =
    "Игровая отметка сохранена. Для этого задания нужен подтверждённый личный вход";
  const requiresVisit =
    !paused &&
    task.rule.source === "visit" &&
    marks?.some((m) => m.gameOnly && m.visitRevisions?.includes(task.revision));
  const prior = requiresEarly
    ? "Игровая отметка сохранена. Для этого задания нужен подтверждённый ранний вход. Срок этой ночи прошёл.\n"
    : requiresVisit
      ? personal + ".\n"
      : "";
  if (!next || !task.next)
    return prior + "В этом периоде уже не успеть. Прогресс сохранён.";
  if (paused) return "На паузе · прогресс сохранён";
  if (task.rule.period === "rolling") {
    const plan = seriesPlan(task, next);
    if (plan) return prior + plan;
  }
  const { zone, title } = task.next;
  const self = task.rule.source === "self";
  const span = self ? stationWindow(task.next, ways) : undefined;
  const start = span?.open ?? task.next.start;
  const shortened =
    span &&
    (!task.boundary || Date.parse(span.close) <= Date.parse(task.boundary));
  const stop = shortened ? span.close : task.boundary;
  const today = now && Date.parse(now) >= Date.parse(start);
  const at = moment(start, zone);
  const end = stop && moment(stop, zone);
  const sameDate = end && at.split(",")[0] === end.split(",")[0];
  const deadline =
    end && stop && (sameDate && !today ? clock(stop, zone) : end);
  if (
    today &&
    Date.parse(now) < Date.parse(task.next.end) &&
    task.rule.source === "visit" &&
    marks?.some((m) => m.event === task.next?.event && m.gameOnly)
  ) {
    return (
      personal + (deadline ? " до " + deadline + " включительно" : "") + "."
    );
  }
  const opening =
    task.rule.source === "self"
      ? today
        ? "Ночь уже идёт · отметьтесь"
        : "Отметьтесь с " + at
      : today
        ? "Ночь уже идёт · приходите"
        : "Приходите " + at;
  const schedule =
    (deadline
      ? " до " + deadline + (shortened ? " · точка закроется" : " включительно")
      : "") +
    " · " +
    (title || "Вечеринка клуба");
  const choices = starts(task, ways);
  if (choices) return prior + choices;
  return (
    prior +
    (task.cycle > 1 && !task.best ? "Новый круг · " : "") +
    opening +
    schedule
  );
}

// Counting uses operating dates. The club may actually open on the following calendar date.
export function windowEnd(day: string, nights: Night[]) {
  const last = nights.find((n) => n.date === day);
  if (!last) return dateLabel(day);
  const localDay = (time: string) =>
    new Date(time).toLocaleDateString("sv-SE", { timeZone: last.zone });
  const night = "рабочую ночь " + dateLabel(day);
  if (localDay(last.start) !== day)
    return night + " (начало " + moment(last.start, last.zone) + ")";
  return localDay(last.end) === day ? dateLabel(day) : night;
}
function endOfWindow(rule: Rule, night: Night, nights: Night[]) {
  const until = new Date(Date.parse(night.date) + (rule.window - 1) * 86400000)
    .toISOString()
    .slice(0, 10);
  return windowEnd(until < rule.end ? until : rule.end, nights);
}

function starts(task: Task, ways?: Way[]) {
  const { rule, goals, next } = task;
  if (
    !next ||
    rule.period !== "window" ||
    !goals.some((g) => g.laterNights?.length)
  )
    return "";
  const first = goals.filter((g) => !g.missing && !g.laterNights?.length);
  const names = (list: Goal[]) =>
    list.map((g) => "«" + g.step.label + "»").join(" и ");
  const date = (n: Night) =>
    moment(
      (rule.source === "self" ? stationWindow(n, ways)?.open : undefined) ??
        n.start,
      n.zone,
    );
  const lines = [
    "Срок начинается автоматически.\nПервый зачёт " +
      date(next) +
      " — " +
      (first.length ? "только " + names(first) : "ни одной ступени") +
      " (по " +
      endOfWindow(rule, next, task.calendar ?? [next]) +
      "). До следующей ступени в этом круге не успеть.",
  ];
  const options = new Map<string, Night[]>();
  for (const goal of goals)
    if (goal.laterNights?.length)
      options.set(goal.laterNights[0].night, goal.laterNights);
  for (const nights of options.values()) {
    const both = goals.filter((g) => g.step.count <= nights.length);
    lines.push(
      "Если первый зачёт " +
        date(nights[0]) +
        ", по " +
        endOfWindow(rule, nights[0], nights) +
        " доступны " +
        names(both) +
        ".",
    );
  }
  if (rule.source === "self")
    lines.push("До " + rule.cutoff + " включительно, пока доступна точка.");
  else if (rule.cutoff)
    lines.push("Каждую ночь до " + rule.cutoff + " включительно.");
  else if (rule.kind === "early")
    lines.push("Ранний вход по условиям каждой ночи.");
  return lines.join("\n");
}

export function previewWarning(rule: Rule, dates: Night[]) {
  if (
    rule.period !== "window" ||
    !dates.length ||
    !rule.steps.length ||
    ["weekly", "all"].includes(rule.kind)
  )
    return "";
  const target = rule.steps[rule.steps.length - 1].count;
  const last = dates[target - 1];
  if (!last) return "";
  const first = dates[0];
  const need =
    1 + Math.round((Date.parse(last.date) - Date.parse(first.date)) / 86400000);
  if (need <= rule.window) return "";
  const count = dates.filter(
    (d) => Date.parse(d.date) - Date.parse(first.date) < rule.window * 86400000,
  ).length;
  return (
    "При первом зачёте " +
    moment(first.start, first.zone) +
    " до конца срока (" +
    endOfWindow(rule, first, dates) +
    ") доступно ночей — " +
    count +
    " из " +
    target +
    ". " +
    (rule.repeat
      ? "Новый круг откроется только после последней ступени. "
      : "") +
    "Увеличьте срок до " +
    need +
    " дн., добавьте ночи в начало периода или снизьте порог."
  );
}
