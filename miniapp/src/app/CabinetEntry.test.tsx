import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CabinetEntry, { resolveCabinet } from "./CabinetEntry";
import type { WorkspaceLocation } from "../modules/client/ClubNightWorkspaceViews";
import {
  onboardingRequest,
  OnboardingError,
} from "../modules/client/onboarding.api";

const auth = vi.hoisted(() => ({ initData: "signed-A", refreshEpoch: 1, restoring: false }));
vi.mock("../modules/auth/hooks/useInitData", () => ({
  useInitData: () => auth,
}));
vi.mock("../modules/client/onboarding.api", async (load) => ({
  ...(await load<typeof import("../modules/client/onboarding.api")>()),
  onboardingRequest: vi.fn(),
}));
vi.mock("../shared/api/http", () => ({ setInitData: vi.fn() }));
vi.mock("../modules/client/ClientAccess", () => ({
  default: ({ workspaceMemory }: { workspaceMemory: Map<string, WorkspaceLocation> }) => <>
    <input aria-label="private draft" defaultValue="" />
    <button onClick={() => workspaceMemory.set("42", {
      tab: "finance", night: "7", nights: {}, search: "", filter: "", tableMap: false,
    })}>Remember current night</button>
    {workspaceMemory.has("42") && <output>Remembered night</output>}
  </>,
}));
vi.mock("../modules/platform-owner/PlatformOwnerAccess", () => ({
  default: () => <div>protected owner cabinet</div>,
}));
vi.mock("../modules/support/pages/SupportShell", () => ({
  default: () => <div>permitted staff context</div>,
}));
const request = vi.mocked(onboardingRequest);
const forbidden = () => new OnboardingError(403, "forbidden");
const signal = () => new AbortController().signal;

beforeEach(() => {
  vi.clearAllMocks();
  auth.initData = "signed-A";
  auth.refreshEpoch = 1;
  auth.restoring = false;
  Object.defineProperty(document, "hidden", {
    value: false,
    configurable: true,
  });
});

describe("server-authorized main cabinet entry", () => {
  it("shows the Telegram authorization screen when launch data is missing", async () => {
    auth.initData = "";
    render(<CabinetEntry />);
    await screen.findByRole("heading", { name: "Нужна авторизация в Telegram" });
    expect(request).not.toHaveBeenCalled();
  });

  it("routes an exact owner without a guest or client probe", async () => {
    request.mockResolvedValueOnce({ platformOwner: true });
    expect(await resolveCabinet("signed-owner", signal())).toEqual({ destination: "owner" });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0].slice(0, 2)).toEqual([
      "signed-owner",
      "/api/platform/access",
    ]);
  });
  it("routes an ordinary client from validated context", async () => {
    request
      .mockRejectedValueOnce(forbidden())
      .mockResolvedValueOnce({ clients: [{ id: "1" }] });
    expect(await resolveCabinet("signed-client", signal())).toEqual({ destination: "client", clients: [{ id: "1" }] });
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("routes staff only after server returns permitted clubs", async () => {
    request
      .mockRejectedValueOnce(forbidden())
      .mockResolvedValueOnce({ clients: [] })
      .mockResolvedValueOnce([{ id: 4 }]);
    expect(await resolveCabinet("signed-staff", signal())).toEqual({ destination: "support" });
    expect(request.mock.calls[2][1]).toBe("/api/support/staff/clubs");
  });
  it("keeps ordinary guest fallback when both management scopes are absent", async () => {
    request
      .mockRejectedValueOnce(forbidden())
      .mockResolvedValueOnce({ clients: [] })
      .mockRejectedValueOnce(forbidden());
    expect(await resolveCabinet("signed-guest", signal())).toEqual({ destination: "guest" });
  });
  it.each([401, 500, 0])(
    "does not misclassify access failure %s as guest",
    async (status) => {
      const attempts = status === 401 ? 1 : 3;
      for (let index = 0; index < attempts; index++)
        request.mockRejectedValueOnce(new OnboardingError(status, "failed"));
      await expect(
        resolveCabinet("signed-client", signal()),
      ).rejects.toMatchObject({ status });
      expect(request).toHaveBeenCalledTimes(attempts);
    },
  );
  it("fails closed if a refreshed working credential has lost the club assignment", async () => {
    const launchData = (hash: string) => new URLSearchParams({
      user: JSON.stringify({ id: 123 }), hash,
    }).toString();
    let granted = true;
    auth.initData = launchData("before");
    request.mockImplementation(async (_credential, path) => {
      if (path === "/api/platform/access") throw forbidden();
      if (path === "/api/client/context") return { clients: granted ? [{ id: "1" }] : [] };
      throw new Error("Guest or support fallback must not be probed");
    });
    const view = render(<CabinetEntry />);
    await screen.findByLabelText("private draft");
    granted = false;
    auth.initData = launchData("after");
    auth.refreshEpoch++;
    view.rerender(<CabinetEntry />);
    await screen.findByRole("heading", { name: "Доступ утрачен" });
    expect(screen.queryByLabelText("private draft")).toBeNull();
  });
  it("preserves a mounted draft while hidden and revalidates before showing it", async () => {
    request.mockImplementation(async (_credential, path) => {
      if (path === "/api/platform/access") throw forbidden();
      return { clients: [{ id: "1" }] };
    });
    const view = render(<CabinetEntry />);
    const input = await screen.findByLabelText("private draft");
    fireEvent.change(input, { target: { value: "unsaved venue" } });
    Object.defineProperty(document, "hidden", {
      value: true,
      configurable: true,
    });
    auth.initData = "";
    auth.refreshEpoch++;
    view.rerender(<CabinetEntry />);
    expect(input.closest("[hidden]")).not.toBeNull();
    Object.defineProperty(document, "hidden", {
      value: false,
      configurable: true,
    });
    auth.initData = "signed-A";
    auth.refreshEpoch++;
    view.rerender(<CabinetEntry />);
    await waitFor(() => expect(input.closest("[hidden]")).toBeNull());
    expect(
      (screen.getByLabelText("private draft") as HTMLInputElement).value,
    ).toBe("unsaved venue");
  });
  it("keeps a private draft mounted during a visible Telegram SDK credential gap", async () => {
    request.mockImplementation(async (_credential, path) => {
      if (path === "/api/platform/access") throw forbidden();
      return { clients: [{ id: "1" }] };
    });
    const view = render(<CabinetEntry />);
    const input = await screen.findByLabelText("private draft");
    fireEvent.change(input, { target: { value: "pending draft" } });
    auth.initData = "";
    auth.restoring = true;
    auth.refreshEpoch++;
    view.rerender(<CabinetEntry />);
    await screen.findByRole("heading", { name: "Проверяем доступ к кабинету…" });
    expect(input.isConnected).toBe(true);
    expect(input.closest("[hidden]")).not.toBeNull();
    auth.initData = "signed-A";
    auth.restoring = false;
    auth.refreshEpoch++;
    view.rerender(<CabinetEntry />);
    await waitFor(() => expect(input.closest("[hidden]")).toBeNull());
    expect((screen.getByLabelText("private draft") as HTMLInputElement).value).toBe("pending draft");
  });
  it("keeps the same private draft visible after transient context checks fail", async () => {
    let offline = false;
    vi.spyOn(navigator, "onLine", "get").mockImplementation(() => !offline);
    request.mockImplementation(async (_credential, path) => {
      if (path === "/api/platform/access") throw forbidden();
      if (offline) throw new OnboardingError(0, "network_unavailable");
      return { clients: [{ id: "1" }] };
    });
    const view = render(<CabinetEntry />);
    const input = await screen.findByLabelText<HTMLInputElement>("private draft");
    fireEvent.change(input, { target: { value: "unsaved venue" } });
    offline = true;
    auth.refreshEpoch++;
    view.rerender(<CabinetEntry />);
    await screen.findByText("Не удалось перепроверить доступ. Проверьте соединение.");
    expect(input.closest("[hidden]")).toBeNull();
    offline = false;
    fireEvent.click(screen.getByRole("button", { name: "Повторить проверку" }));
    await waitFor(() => expect(screen.queryByText("Перепроверяем доступ к кабинету…")).toBeNull());
    expect(screen.getByLabelText("private draft")).toBe(input);
    expect(input.value).toBe("unsaved venue");
  });
  it("keeps an expired launch closed through a later foreground event", async () => {
    let expired = false;
    request.mockImplementation(async (_credential, path) => {
      if (path === "/api/platform/access") throw forbidden();
      if (expired) throw new OnboardingError(401, "unauthorized");
      return { clients: [{ id: "1" }] };
    });
    const view = render(<CabinetEntry />);
    await screen.findByLabelText("private draft");
    expired = true;
    auth.refreshEpoch++;
    view.rerender(<CabinetEntry />);
    await screen.findByRole("heading", { name: "Срок авторизации Telegram истёк" });
    const calls = request.mock.calls.length;
    auth.refreshEpoch++;
    view.rerender(<CabinetEntry />);
    expect(screen.getByRole("heading", { name: "Срок авторизации Telegram истёк" })).toBeTruthy();
    expect(screen.queryByLabelText("private draft")).toBeNull();
    expect(request).toHaveBeenCalledTimes(calls);
    expired = false;
    auth.initData = "signed-B";
    auth.refreshEpoch++;
    view.rerender(<CabinetEntry />);
    await screen.findByLabelText("private draft");
    auth.initData = "signed-A";
    auth.refreshEpoch++;
    view.rerender(<CabinetEntry />);
    expect(screen.getByRole("heading", { name: "Срок авторизации Telegram истёк" })).toBeTruthy();
    expect(screen.queryByLabelText("private draft")).toBeNull();
  });
  it("clears private state when identity changes and reports a visible auth failure", async () => {
    request.mockImplementation(async (credential, path) => {
      if (credential === "signed-B")
        throw new OnboardingError(401, "unauthorized");
      if (path === "/api/platform/access") throw forbidden();
      return { clients: [{ id: "1" }] };
    });
    const view = render(<CabinetEntry />);
    await screen.findByLabelText("private draft");
    auth.initData = "signed-B";
    auth.refreshEpoch++;
    view.rerender(<CabinetEntry />);
    expect(screen.queryByLabelText("private draft")).toBeNull();
    await screen.findByText("Нужна авторизация в Telegram");
    expect(screen.queryByText("protected owner cabinet")).toBeNull();
  });
  it("restores a verified account's working night after credential rotation and clears it for another subject", async () => {
    const signed = (id: number, hash: string) => new URLSearchParams({
      user: JSON.stringify({ id }), hash,
    }).toString();
    request.mockImplementation(async (_credential, path) => {
      if (path === "/api/platform/access") throw forbidden();
      return { clients: [{ id: "1", clubs: [{ id: "42" }] }] };
    });
    auth.initData = signed(123, "first");
    const view = render(<CabinetEntry />);
    fireEvent.click(await screen.findByRole("button", { name: "Remember current night" }));
    auth.initData = signed(123, "second");
    auth.refreshEpoch++;
    view.rerender(<CabinetEntry />);
    await screen.findByText("Remembered night");

    auth.initData = signed(456, "separate");
    auth.refreshEpoch++;
    view.rerender(<CabinetEntry />);
    await screen.findByRole("button", { name: "Remember current night" });
    expect(screen.queryByText("Remembered night")).toBeNull();
  });
  it("clears a revoked client cabinet without querying guest or staff fallback", async () => {
    let active = true;
    request.mockImplementation(async (_credential, path) => {
      if (path === "/api/platform/access") throw forbidden();
      return { clients: active ? [{ id: "1" }] : [] };
    });
    const view = render(<CabinetEntry />);
    const input = await screen.findByLabelText("private draft");
    fireEvent.change(input, { target: { value: "private pending" } });
    active = false;
    request.mockClear();
    auth.refreshEpoch++;
    view.rerender(<CabinetEntry />);
    await screen.findByText("Доступ утрачен");
    expect(screen.queryByLabelText("private draft")).toBeNull();
    expect(request.mock.calls.map((call) => call[1])).toEqual([
      "/api/platform/access",
      "/api/client/context",
    ]);
  });
});
