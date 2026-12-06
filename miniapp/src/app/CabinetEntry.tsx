import { useEffect, useRef, useState } from "react";
import { telegramPresentationSubject } from "../modules/auth/telegramPresentationSubject";
import { useInitData } from "../modules/auth/hooks/useInitData";
import {
  onboardingRequest,
  OnboardingError,
  recoverableClientRead,
  retryClientRead,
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

function cabinetRead<T>(credential: string, path: string, signal: AbortSignal) {
  return retryClientRead(() => onboardingRequest<T>(credential, path, { signal, timeoutMs: 8_000 }), signal);
}

/** Each response is signed-identity scoped; URL modes and claimed roles are never consulted. */
export async function resolveCabinet(
  credential: string,
  signal: AbortSignal,
  previousDestination?: Destination,
): Promise<CabinetDestination> {
  try {
    const owner = await cabinetRead<{ platformOwner: boolean }>(
      credential,
      "/api/platform/access",
      signal,
    );
    if (owner.platformOwner !== true)
      throw new Error("Invalid access response");
    return { destination: "owner" };
  } catch (error) {
    if (!(error instanceof OnboardingError) || error.status !== 403)
      throw error;
  }
  const context = await cabinetRead<{ clients: ClientSummary[] }>(
    credential,
    "/api/client/context",
    signal,
  );
  if (!Array.isArray(context.clients))
    throw new Error("Invalid client context");
  if (context.clients.length) return { destination: "client", clients: context.clients };
  if (previousDestination === "client")
    throw new OnboardingError(403, "access_lost");
  try {
    const clubs = await cabinetRead<unknown[]>(
      credential,
      "/api/support/staff/clubs",
      signal,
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
  const closedCredential = useRef<{ credential: string; status: "revoked" | "expired" | "unauthorized" }>();
  const canRetain = (credential: string) =>
    mountedCredential.current === credential && lastAuthorized.current?.destination === "client";
  const workspaceMemory = useRef(new Map<string, WorkspaceLocation>());
  const [mounted, setMounted] = useState<CabinetDestination & { credential: string }>();
  if (initData || (!document.hidden && !restoring && !(recoverable && mounted?.destination === "client"))) lastCredential.current = initData;
  const [access, setAccess] = useState({
    credential: "",
    epoch: -1,
    status: "loading",
  });
  useEffect(() => {
    if (!initData || closedCredential.current?.credential === initData) return;
    const controller = new AbortController();
    setAccess((previous) => ({
      credential: initData,
      epoch: refreshEpoch,
      status: previous.credential === initData && canRetain(initData) &&
            (previous.status === "allowed" || previous.status === "checking" || previous.status === "degraded")
          ? "checking" : "loading",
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
            const directory = await cabinetRead<GuestDirectory>(initData, `${guestRoot}/entry`, controller.signal);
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
        const wasMounted = mountedCredential.current === initData;
        const terminal = status === 403 ? "revoked" : status === 401 ? wasMounted ? "expired" : "unauthorized" : undefined;
        if (terminal) {
          closedCredential.current = { credential: initData, status: terminal };
          mountedCredential.current = "";
          workspaceMemory.current.clear();
          setMounted(undefined);
        }
        setAccess({
          credential: initData,
          epoch: refreshEpoch,
          status: terminal ?? (recoverableClientRead(error) && canRetain(initData) ? "degraded" : "error"),
        });
      });
    return () => controller.abort();
  }, [initData, refreshEpoch, attempt, onGuest]);
  const currentAccess = access.credential === initData &&
    (access.epoch === refreshEpoch ||
      (["allowed", "checking", "degraded"].includes(access.status) && mounted?.destination === "client"));
  const status = initData
    ? closedCredential.current?.credential === initData
      ? closedCredential.current.status : currentAccess ? access.status : "loading"
    : restoring || document.hidden ? "loading" : "unauthorized";
  const current =
    mounted?.credential === lastCredential.current ? mounted : undefined;
  const showWorkspace = status === "allowed" || status === "checking" || status === "degraded";
  return (
    <>
      {status === "checking" && <p className="po-notice pointer-events-none fixed inset-x-0 top-0 z-50" role="status">Перепроверяем доступ к кабинету…</p>}
      {status === "degraded" && <div className="po-notice" role="alert">
        <p>Не удалось перепроверить доступ. Проверьте соединение.</p>
        <button className="ob-button" type="button" onClick={() => setAttempt((value) => value + 1)}>Повторить проверку</button>
      </div>}
      {current && (
        <div hidden={!showWorkspace} key={current.credential}>
          {current.destination === "owner" && <PlatformOwnerAccess onGuest={onGuest} />}
          {current.destination === "client" && (
            <ClientAccess initialToken={null} initialClients={current.clients}
              workspaceMemory={workspaceMemory.current} />
          )}
          {current.destination === "support" && <SupportShell />}
        </div>
      )}
      {!showWorkspace && (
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
