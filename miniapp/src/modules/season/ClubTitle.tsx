import {
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import { Check, ChevronRight, EyeOff, RefreshCw } from "lucide-react";
import { moment } from "./season";
import {
  Audience,
  CommunityHeading,
  GroupName,
  Previous,
  Sample,
  reason,
  useCommunity,
  type CommunityApi,
  type Earlier,
  type Place,
} from "./community";

type Offer = {
  id: string;
  title: string;
  achievement: string;
  until: string;
  renewable: boolean;
  zone: string;
};
type View = {
  revision: number;
  club: string;
  name?: string;
  group?: Place;
  link?: string;
  title?: string;
  zone: string;
  now: string;
  until?: string;
  wanted: boolean;
  state: string;
  reason?: string;
  offers: Offer[];
  previous: Earlier[];
  lastReason?: string;
  confirmed?: string;
};
type Props = {
  request: CommunityApi;
  url: string;
  back: () => void;
  inner: MutableRefObject<(() => void) | undefined>;
};

function status(v: View) {
  if (v.state === "UNKNOWN") return "Исход неизвестен";
  if (v.state === "FOREIGN") return "Нужна сверка";
  if (!v.wanted && v.state !== "HIDDEN") return "Согласие отозвано";
  if (v.wanted && v.state === "SHOWN")
    return v.reason ? "Последний подтверждённый титул" : "Титул в группе";
  if (v.wanted) return "Проверяем показ";
  return "Без титула";
}
function currentNote(v: View) {
  if (!v.wanted && v.state !== "HIDDEN") {
    if (v.reason === "staff")
      return "Согласие отозвано. Снятие не подтверждено. Проверьте подпись в группе. Снять её поможет администратор.";
    return "Согласие больше не действует. Снятие не подтверждено. Подпись может оставаться в этой группе. Проверьте её в Telegram. Если она осталась, обратитесь к администратору группы.";
  }
  if (v.reason && !v.wanted) return "";
  if (!v.wanted && v.lastReason === "refused")
    return "Telegram не подтвердил установку. Проверьте членство и права группы.";
  if (!v.wanted && ["absent", "removed"].includes(v.lastReason ?? ""))
    return "Снятие подтверждено. Ранее пересланные сообщения или их копии могут сохраниться.";
  return "";
}

// Keep both decisions reachable above the safe area. A long group name may
// push the audience notice below the fold even when the buttons are visible.
function Approval({
  group,
  busy,
  approve,
  cancel,
}: {
  group: Place;
  busy: boolean;
  approve: () => void;
  cancel: () => void;
}) {
  const note = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useLayoutEffect(() => {
    const notice = note.current;
    const footer = bar.current;
    if (!notice || !footer || seen) return;
    const check = () => {
      if (
        notice.getBoundingClientRect().bottom <=
        footer.getBoundingClientRect().top + 1
      )
        setSeen(true);
    };
    window.scrollTo(0, 0);
    check();
    window.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    const size =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(check);
    size?.observe(notice);
    size?.observe(footer);
    return () => {
      window.removeEventListener("scroll", check);
      window.removeEventListener("resize", check);
      size?.disconnect();
    };
  }, [seen]);
  return (
    <>
      <div ref={note} className="ct-audience">
        <Audience group={group} />
      </div>
      <div ref={bar} className="ct-decision">
        {!seen && <small>Прокрутите условия до конца</small>}
        <button
          className="gc-primary"
          type="button"
          disabled={busy || !seen}
          onClick={approve}
        >
          Подтверждаю показ
        </button>
        <button
          className="gc-secondary"
          type="button"
          disabled={busy}
          onClick={cancel}
        >
          Отменить
        </button>
      </div>
    </>
  );
}

export function ClubTitle({ request, url, back, inner }: Props) {
  const { value, load, busy, blocked, message, saving } = useCommunity<View>(
    request,
    url,
  );
  const [dialog, choose] = useState<{ offer: Offer; source: View }>();
  const choice =
    dialog?.source === value && !message ? dialog?.offer : undefined;
  const updating = !!value?.wanted;
  const renewal = updating && value?.title === choice?.title;
  const caption = renewal
    ? "Продлить титул"
    : updating
      ? "Сменить титул"
      : "Показать титул";
  const goBack = () => {
    if (saving.current) return;
    if (choice) choose(undefined);
    else back();
  };
  useLayoutEffect(() => {
    inner.current = goBack;
    return () => {
      inner.current = undefined;
    };
  });
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [choice, message, value]);
  useLayoutEffect(() => {
    if (!value) return;
    const bounds = [value.until, ...value.offers.map((o) => o.until)]
      .filter(Boolean)
      .map((time) => Date.parse(time!) - Date.parse(value.now))
      .filter((ms) => ms > 0 && ms < 2_147_480_000);
    if (!bounds.length) return;
    const timer = window.setTimeout(
      () => {
        choose(undefined);
        void load();
      },
      Math.min(...bounds) + 50,
    );
    return () => window.clearTimeout(timer);
  }, [value, load]);

  async function command(action: "show" | "hide") {
    if (!value?.link || busy || (action === "show" && !choice)) return;
    await load({
      action,
      revision: value.revision,
      link: value.link,
      offer: choice?.id,
    });
    choose(undefined);
    window.scrollTo(0, 0);
  }
  const options =
    value?.offers.filter(
      (o) =>
        !value.wanted ||
        value.title !== o.title ||
        (o.renewable &&
          value.until &&
          Date.parse(o.until) > Date.parse(value.until)),
    ) ?? [];
  return (
    <section className="sp ct-title" aria-label="Титул в чате">
      <CommunityHeading
        back={goBack}
        caption={choice ? caption : "Титул в чате"}
        club={value?.club}
        guest
      />
      {message && (
        <p role="alert" className="ct-warning">
          {message}
        </p>
      )}
      {value && choice && value.group ? (
        <>
          <div className="sp-box sp-live">
            <GroupName group={value.group} />
            <Sample name={value.name || "Вы"} title={choice.title} />
            {renewal && value.until && (
              <small>Сейчас до {moment(value.until, value.zone)}.</small>
            )}
            <p>
              {renewal ? "Новый срок" : "Срок показа"} ·{" "}
              <strong>до {moment(choice.until, choice.zone)}</strong> по времени
              клуба.
            </p>
            {updating && !renewal && (
              <p>Заменит «{value.title}» в этой группе.</p>
            )}
          </div>
          <small>
            Скрыть можно в любой момент.{" "}
            {choice.renewable
              ? "Продление только с вашего согласия."
              : "Без продления."}
          </small>
          <Approval
            key={choice.id}
            group={value.group}
            busy={busy}
            approve={() => void command("show")}
            cancel={goBack}
          />
        </>
      ) : (
        <>
          {value && (
            <>
              {value.group ? (
                <div className="sp-box sp-live">
                  <GroupName group={value.group} />
                  <small className="sp-kicker">
                    {message && value.wanted
                      ? "Последнее известное состояние"
                      : status(value)}
                  </small>
                  {value.title && (
                    <div>
                      <h3>{value.title}</h3>
                      {value.until && (
                        <small>
                          {value.wanted ? "До" : "Выбранный срок до"}{" "}
                          {moment(value.until, value.zone)} · время клуба
                        </small>
                      )}
                      {value.confirmed && value.confirmed !== value.title && (
                        <small>
                          Последняя подтверждённая подпись · {value.confirmed}
                        </small>
                      )}
                    </div>
                  )}
                  {currentNote(value) && (
                    <p role="status">{currentNote(value)}</p>
                  )}
                  {value.wanted && (
                    <button
                      type="button"
                      className="gc-secondary"
                      disabled={busy}
                      onClick={() => void command("hide")}
                    >
                      <EyeOff size={17} />
                      Скрыть титул
                    </button>
                  )}
                </div>
              ) : (
                <p>Клуб сейчас без гостевой группы.</p>
              )}
              {value.reason && value.reason !== "pending" && (
                <p className="ct-warning">
                  {value.reason === "staff"
                    ? "Показ недоступен. Достижения сохранены."
                    : reason(value.reason)}
                </p>
              )}
              <Previous list={value.previous} />
              {value.group && !value.reason && !message && (
                <>
                  {options.length > 0 ? (
                    <>
                      <h3>
                        {value.wanted
                          ? "Сменить или продлить"
                          : "Доступны для показа"}
                      </h3>
                      {options.map((o) => (
                        <button
                          className="sp-award"
                          type="button"
                          key={o.id}
                          disabled={busy}
                          onClick={() => choose({ offer: o, source: value })}
                        >
                          <span>
                            <Check size={19} />
                          </span>
                          <div>
                            <strong>
                              {o.title === value.title && value.wanted
                                ? "Продлить · "
                                : ""}
                              {o.title}
                            </strong>
                            {o.title !== o.achievement && (
                              <small>{o.achievement}</small>
                            )}
                            <small>До {moment(o.until, o.zone)}</small>
                          </div>
                          <ChevronRight size={19} />
                        </button>
                      ))}
                    </>
                  ) : (
                    <small>
                      {value.wanted
                        ? "Пока нет других титулов или более позднего срока."
                        : "Пока нет действующих достижений, которые клуб разрешил показывать. Титулы за визиты требуют подтверждённого личного входа."}
                    </small>
                  )}
                </>
              )}
              <small>
                Скрытие не влияет на награды и коллекцию. Поделиться карточкой
                можно отдельно в «Наградах».
              </small>
            </>
          )}
          {busy && <p role="status">Проверяем состояние…</p>}
          {!blocked && (
            <button
              className="gc-secondary"
              disabled={busy}
              onClick={() => void load()}
            >
              <RefreshCw size={17} />
              Проверить состояние
            </button>
          )}
        </>
      )}
    </section>
  );
}
