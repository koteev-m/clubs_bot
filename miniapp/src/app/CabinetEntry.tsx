import { useEffect, useRef, useState } from "react";
import { telegramPresentationSubject } from "../modules/auth/telegramPresentationSubject";
import { useInitData } from "../modules/auth/hooks/useInitData";
import {
  onboardingRequest,
  OnboardingError,
} from "../modules/client/onboarding.api";
import type { ClientSummary } from "../modules/client/onboarding.types";
import ClientAccess from "../modules/client/ClientAccess";
import type { WorkspaceLocation } from "../modules/client/ClubNightWorkspaceViews";
import PlatformOwnerAccess from "../modules/platform-owner/PlatformOwnerAccess";
import SupportShell from "../modules/support/pages/SupportShell";
import { setInitData } from "../shared/api/http";
import { guestRoot, type GuestDirectory } from "../modules/guest-cabinet/guest-api";

type Destination = "owner" | "client" | "support" | "guest";
type CabinetDestination =
  | { destination: "client"; clients: ClientSummary[] }
  | { destination: Exclude<Destination, "client"> };

/** Each response is signed-identity scoped; URL modes and claimed roles are never consulted. */
export async function resolveCabinet(
  credential: string,
  signal: AbortSignal,
  previousDestination?: Destination,
): Promise<CabinetDestination> {
  try {
    const owner = await onboardingRequest<{ platformOwner: boolean }>(
      credential,
      "/api/platform/access",
      { signal },
    );
    if (owner.platformOwner !== true)
      throw new Error("Invalid access response");
    return { destination: "owner" };
  } catch (error) {
    if (!(error instanceof OnboardingError) || error.status !== 403)
      throw error;
  }
  const context = await onboardingRequest<{ clients: ClientSummary[] }>(
    credential,
    "/api/client/context",
    { signal },
  );
  if (!Array.isArray(context.clients))
    throw new Error("Invalid client context");
  if (context.clients.length) return { destination: "client", clients: context.clients };
  if (previousDestination === "client")
    throw new OnboardingError(403, "access_lost");
  try {
    const clubs = await onboardingRequest<unknown[]>(
      credential,
      "/api/support/staff/clubs",
      { signal },
    );
    if (!Array.isArray(clubs)) throw new Error("Invalid staff context");
    return { destination: clubs.length ? "support" : "guest" };
  } catch (error) {
    if (error instanceof OnboardingError && error.status === 403)
      return { destination: "guest" };
    throw error;
  }
}

export default function CabinetEntry({ onGuest }: { onGuest?: () => void } = {}) {
  const { initData, refreshEpoch = 0, restoring = false, recoverable, retryAuthorization, closeMiniApp } = useInitData({ clientRecovery: true });
  const lastCredential = useRef("");
  const lastAuthorized = useRef<{
    subject: string;
    destination: Destination;
  }>();
  const [attempt, setAttempt] = useState(0);
  const mountedCredential = useRef("");
  const workspaceMemory = useRef(new Map<string, WorkspaceLocation>());
  const [mounted, setMounted] = useState<CabinetDestination & { credential: string }>();
  if (initData || (!document.hidden && !restoring && !(recoverable && mounted?.destination === "client"))) lastCredential.current = initData;
  const [access, setAccess] = useState({
    credential: "",
    epoch: -1,
    status: "loading",
  });
  useEffect(() => {
    if (!initData) return;
    const controller = new AbortController();
    setAccess((previous) => ({
      credential: initData,
      epoch: refreshEpoch,
      status: previous.credential === initData &&
            previous.status === "allowed" &&
            lastAuthorized.current?.destination === "client"
          ? "allowed"
          : "loading",
    }));
    resolveCabinet(
      initData,
      controller.signal,
      lastAuthorized.current?.subject === telegramPresentationSubject(initData)
        ? lastAuthorized.current.destination
        : undefined,
    )
      .then(async (result) => {
        const { destination } = result;
        if (destination === "guest" && onGuest) {
          try {
            const directory = await onboardingRequest<GuestDirectory>(initData, `${guestRoot}/entry`, { signal: controller.signal });
            if (controller.signal.aborted) return;
            if (!Array.isArray(directory.clubs)) throw new Error("Invalid guest directory");
            onGuest();
            return;
          } catch (error) {
            if (controller.signal.aborted) return;
            if (!(error instanceof OnboardingError) || error.status !== 404) throw error;
          }
        }
        if (controller.signal.aborted) return;
        setInitData(initData);
        const subject = telegramPresentationSubject(initData);
        if (destination !== "client" || lastAuthorized.current?.subject !== subject) {
          workspaceMemory.current.clear();
        }
        if (result.destination === "client") {
          const allowedClubs = new Set(result.clients.flatMap(({ clubs = [] }) => clubs.map(({ id }) => id)));
          for (const clubId of workspaceMemory.current.keys()) {
            if (!allowedClubs.has(clubId)) workspaceMemory.current.delete(clubId);
          }
        }
        lastAuthorized.current = { subject, destination };
        mountedCredential.current = initData;
        setMounted({ credential: initData, ...result });
        setAccess({
          credential: initData,
          epoch: refreshEpoch,
          status: "allowed",
        });
        if (destination === "guest") {
          const url = new URL(window.location.href);
          url.searchParams.set("mode", "guest");
          window.location.replace(url);
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const status = error instanceof OnboardingError ? error.status : undefined;
        if (status === 401 || status === 403) {
          workspaceMemory.current.clear();
          setMounted(undefined);
        }
        setAccess({
          credential: initData,
          epoch: refreshEpoch,
          status: status === 403 ? "revoked"
            : status === 401 ? mountedCredential.current === initData ? "expired" : "unauthorized"
            : "error",
        });
      });
    return () => controller.abort();
  }, [initData, refreshEpoch, attempt, onGuest]);
  const currentAccess = access.credential === initData &&
    (access.epoch === refreshEpoch ||
      (access.status === "allowed" && mounted?.destination === "client"));
  const status = initData
    ? currentAccess ? access.status : "loading"
    : restoring || document.hidden ? "loading" : "unauthorized";
  const current =
    mounted?.credential === lastCredential.current ? mounted : undefined;
  return (
    <>
      {current && (
        <div hidden={status !== "allowed"} key={current.credential}>
          {current.destination === "owner" && <PlatformOwnerAccess onGuest={onGuest} />}
          {current.destination === "client" && (
            <ClientAccess initialToken={null} initialClients={current.clients}
              workspaceMemory={workspaceMemory.current} />
          )}
          {current.destination === "support" && <SupportShell />}
        </div>
      )}
      {status !== "allowed" && (
        <main
          lang="ru"
          className="min-h-screen bg-canvas p-6"
          aria-busy={status === "loading"}
        >
          <h1>
            {status === "loading"
              ? "Проверяем доступ к кабинету…"
              : status === "unauthorized"
                ? "Нужна авторизация в Telegram"
                : status === "expired"
                  ? "Срок авторизации Telegram истёк"
                  : status === "revoked"
                  ? "Доступ утрачен"
                  : "Не удалось проверить доступ"}
          </h1>
          {(status === "unauthorized" || status === "expired") && (
            <p>{status === "unauthorized" && current?.destination === "client"
              ? "Telegram пока не вернул доступ. Несохранённые изменения остаются в этом окне."
              : "Откройте мини-приложение заново из Telegram."}</p>
          )}
          {status === "unauthorized" && <button type="button" onClick={retryAuthorization}>Проверить доступ снова</button>}
          {status === "revoked" && <p>В рабочем кабинете больше нет доступных назначений.</p>}
          {status === "error" && (
            <>
              <p>Проверьте соединение и повторите попытку.</p>
              <button onClick={() => setAttempt((value) => value + 1)}>
                Повторить проверку
              </button>
            </>
          )}
          <button type="button" onClick={closeMiniApp}>Закрыть мини-приложение</button>
        </main>
      )}
    </>
  );
}
