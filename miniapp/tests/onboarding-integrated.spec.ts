import {
  expect,
  test,
  APIRequestContext,
  Page,
  Locator,
} from "@playwright/test";
import { contrast, telegramTheme } from "./telegram-theme";

async function identity(
  request: APIRequestContext,
  role: string,
  startParam?: string,
): Promise<string> {
  const response = startParam
    ? await request.post("/fixture/identity/" + role, {
        data: { startParam },
      })
    : await request.get("/fixture/identity/" + role);
  expect(response.ok()).toBe(true);
  return (await response.json()).initData;
}
async function open(page: Page, path: string, initData: string) {
  const current = new URL(page.url());
  const sameDocument = current.pathname + current.search === path;
  await page.goto(
    path +
      "#tgWebAppData=" +
      encodeURIComponent(initData) +
      "&tgWebAppVersion=7.10&tgWebAppPlatform=ios",
  );
  // A fragment-only goto does not reopen the Mini App or refresh its server data.
  if (sameDocument) await page.reload();
}

// A single club opens directly; several memberships require an explicit space.
async function selectSpace(
  page: Page,
  clientName: string,
  clubName?: string,
) {
  await page.waitForFunction(
    ({ clientName, clubName }) =>
      [...document.querySelectorAll("h1")].some(
        (heading) =>
          heading.textContent === clientName ||
          (clubName && heading.textContent === clubName),
      ) ||
      [...document.querySelectorAll("button")].some((button) =>
        button.textContent?.includes(clientName),
      ),
    { clientName, clubName },
  );
  if (clubName && (await page.getByRole("heading", { name: clubName, exact: true }).isVisible())) {
    await openLeaderSettings(page);
    await page.getByRole("button", { name: /^Заведения и заявки/ }).click();
  } else {
    const space = page.getByRole("button", { name: new RegExp(clientName) });
    if (await space.isVisible()) await space.click();
    if (clubName) await openLeaderSettings(page);
  }
  await expect(
    page.getByRole("heading", { name: clientName, exact: true }),
  ).toBeVisible();
}

async function openLeaderSettings(page: Page) {
  await page.getByRole("navigation", { name: "Кабинет руководителя" })
    .getByRole("button", { name: "Настройки" }).click();
}

test("packaged JDBC journey accepts once, creates privately under limit, reopens and raises capacity", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(90000);
  const owner = await browser.newPage({
    baseURL,
    viewport: { width: 390, height: 844 },
  });
  const recipient = await browser.newPage({
    baseURL,
    viewport: { width: 390, height: 844 },
  });
  const foreign = await browser.newPage({ baseURL });
  const ownerCredential = await identity(request, "owner");
  const recipientCredential = await identity(request, "recipient");
  const foreignCredential = await identity(request, "foreign");
  const paths: string[] = [];
  recipient.on("request", (req) => {
    if (new URL(req.url()).pathname.startsWith("/api/"))
      paths.push(new URL(req.url()).pathname);
  });
  await open(owner, "/app", ownerCredential);
  await expect(
    owner.getByRole("heading", {
      name: "Управление платформой",
      exact: true,
    }),
  ).toBeVisible();
  await owner.getByRole("button", { name: "Пригласить клиента" }).click();
  const clientName = "Synthetic simplified " + Date.now();
  await owner.getByLabel("Название клиента или компании").fill(clientName);
  await owner.getByLabel("Имя получателя").fill("Synthetic recipient");
  await expect(owner.getByLabel("Разрешено заведений")).toHaveValue("1");
  const issueResponse = owner.waitForResponse(
    (r) => r.url().endsWith("/api/platform/onboarding/invitations") && r.ok(),
  );
  await owner.getByRole("button", { name: "Создать ссылку" }).click();
  const issued = await (await issueResponse).json();
  await expect(owner).toHaveURL(new RegExp("screen=invitation&resource=" + issued.id + "(?:[&#]|$)"));
  const link = new URL(await owner.getByLabel("Ссылка приглашения").inputValue());
  const launch = link.searchParams.get("startapp")!;
  expect(launch).toMatch(/^ci_[A-Za-z0-9_-]{43}$/);
  await open(recipient, "/app", await identity(request, "recipient", launch));
  await expect(
    recipient.getByRole("heading", { name: "Приглашение клиента" }),
  ).toBeVisible();
  await expect(recipient.getByRole("checkbox")).toHaveCount(0);
  await recipient
    .getByRole("button", { name: "Принять приглашение" })
    .click();
  await expect(recipient.locator(".ob-code")).toHaveCount(0);
  await selectSpace(recipient, clientName);
  await expect(
    recipient.getByText("Для создания нового заведения владелец платформы должен подтвердить владельца бизнеса."),
  ).toBeVisible();
  await open(
    owner,
    "/app?mode=platform-owner&screen=client&resource=" + issued.clientId,
    ownerCredential,
  );
  owner.once("dialog", (dialog) => dialog.accept());
  await owner.getByRole("button", { name: "Люди и доступы" }).click();
  await owner.getByRole("button", { name: "Подтвердить владельца бизнеса" }).click();
  await expect(owner.getByText("Владелец бизнеса", { exact: true })).toBeVisible();
  await recipient.evaluate(() => window.dispatchEvent(new Event("pageshow")));

  await expect(recipient.getByText(/Создано заведений: 0 из 1/)).toBeVisible();
  await expect(recipient.getByText("Можно добавить: 1")).toBeVisible();
  await recipient
    .getByRole("button", { name: "Создать заведение", exact: true })
    .click();
  await recipient
    .getByLabel("Название заведения")
    .fill("Synthetic First Venue");
  await recipient
    .getByLabel("Страна", { exact: true })
    .selectOption({ label: "Россия" });
  await recipient.getByLabel("Город", { exact: true }).fill("Москва");
  await recipient.getByLabel("Город и регион").selectOption("524901");
  await recipient
    .getByLabel("Полный адрес")
    .fill("Synthetic Street 1, помещение 2");
  await expect(recipient.getByLabel("Часовой пояс")).toHaveCount(0);
  await expect(
    recipient.getByRole("button", { name: "Отправить заявку" }),
  ).toHaveCount(0);
  const commands: { key: string; body: string | null }[] = [];
  await recipient.route(
    "**/api/client/clients/" + issued.clientId + "/clubs",
    async (route) => {
      commands.push({
        key: route.request().headers()["idempotency-key"],
        body: route.request().postData(),
      });
      if (commands.length === 1) {
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        return route.abort();
      }
      return route.continue();
    },
  );
  await recipient
    .getByRole("button", { name: "Создать заведение", exact: true })
    .click();
  await expect(
    recipient.getByText("Результат операции пока неизвестен"),
  ).toBeVisible();
  await recipient.goBack();
  await recipient.goForward();
  await expect(recipient.getByLabel("Название заведения")).toHaveValue(
    "Synthetic First Venue",
  );
  await recipient.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(
    recipient.getByText("Результат операции пока неизвестен"),
  ).toBeVisible();
  const replay = recipient.waitForResponse(
    (r) =>
      r.url().endsWith("/clients/" + issued.clientId + "/clubs") && r.ok(),
  );
  await recipient
    .getByRole("button", { name: "Повторить ту же операцию" })
    .click();
  const firstClub = await (await replay).json();
  expect(commands).toHaveLength(2);
  expect(commands[0]).toEqual(commands[1]);
  await expect(
    recipient.getByText("Владелец бизнеса", { exact: true }),
  ).toBeVisible();
  await openLeaderSettings(recipient);
  await recipient.getByRole("button", { name: /^Управление клубом/ }).click();
  await recipient.getByRole("button", { name: /^Профиль/ }).click();
  await expect(
    recipient.getByText("Synthetic Street 1, помещение 2", { exact: true }),
  ).toBeVisible();
  expect(firstClub.timezone).toBe("Europe/Moscow");
  await recipient.screenshot({
    path: test.info().outputPath("saved-private-venue.png"),
    fullPage: true,
  });
  await open(recipient, "/app", recipientCredential);
  await selectSpace(recipient, clientName, "Synthetic First Venue");
  await expect(
    recipient.getByRole("button", { name: /Synthetic First Venue/ }),
  ).toBeVisible();
  await expect(recipient.getByText("Можно добавить: 0")).toBeVisible();
  const body = {
    venueName: "Synthetic Second Venue",
    countryCode: "RU",
    cityId: "524901",
    address: "Synthetic Street 2",
  };
  const denied = await request.post(
    "/api/client/clients/" + issued.clientId + "/clubs",
    {
      headers: {
        "X-Telegram-Init-Data": recipientCredential,
        "Idempotency-Key": "synthetic-denied-second",
      },
      data: body,
    },
  );
  expect(denied.status()).toBe(409);
  expect((await denied.json()).code).toBe("club_limit_reached");
  await open(
    owner,
    "/app?mode=platform-owner&screen=client&resource=" + issued.clientId,
    ownerCredential,
  );
  await owner.getByLabel("Разрешено всего", { exact: true }).fill("2");
  await owner.getByRole("button", { name: "Сохранить лимит" }).click();
  await expect(owner.getByText("Разрешено всего: 2")).toBeVisible();
  await open(recipient, "/app", recipientCredential);
  await selectSpace(recipient, clientName, "Synthetic First Venue");
  await recipient
    .getByRole("button", { name: "Создать заведение", exact: true })
    .click();
  await recipient
    .getByLabel("Название заведения")
    .fill("Synthetic Second Venue");
  await recipient.getByLabel("Страна", { exact: true }).selectOption("RU");
  await recipient.getByLabel("Город", { exact: true }).fill("Москва");
  await recipient.getByLabel("Город и регион").selectOption("524901");
  await recipient.getByLabel("Полный адрес").fill("Synthetic Street 2");
  await recipient
    .getByRole("button", { name: "Создать заведение", exact: true })
    .click();
  await expect(
    recipient.getByRole("heading", {
      name: "Synthetic Second Venue",
      exact: true,
    }),
  ).toBeVisible();
  await open(
    foreign,
    "/app?mode=client&screen=club&resource=" + firstClub.id,
    foreignCredential,
  );
  await expect(foreign.getByText(/Доступ утрачен/)).toBeVisible();
  await expect(
    foreign.getByText("Synthetic Street 1, помещение 2"),
  ).toHaveCount(0);
  const context = await request.get("/api/client/context", {
    headers: { "X-Telegram-Init-Data": recipientCredential },
  });
  expect(
    (await context.json()).clients.find(
      (c: { id: string }) => c.id === issued.clientId,
    ).clubs,
  ).toHaveLength(2);
  expect(paths).not.toContain("/api/clubs");
  expect(
    paths.some((path) =>
      /\/applications(?:$|\/[^/]+\/(submit|approve|club)$)/.test(path),
    ),
  ).toBe(false);
  await owner.getByRole("button", { name: "Люди и доступы" }).click();
  await owner
    .getByRole("button", { name: "Отозвать доступ", exact: true })
    .click();
  const revoke = owner.getByRole("dialog", { name: "Отозвать доступ?" });
  await expect(revoke).toContainText("Synthetic Second Venue");
  await revoke.getByRole("button", { name: "Отмена" }).click();
  await expect(revoke).toHaveCount(0);
  await owner
    .getByRole("button", { name: "Отозвать доступ", exact: true })
    .click();
  await revoke.getByRole("button", { name: "Подтвердить отзыв доступа" }).click();
  await expect(
    owner.getByText("Доступ отозван", { exact: true }),
  ).toBeVisible();
  await recipient.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(recipient.getByText(/Доступ утрачен/)).toBeVisible();
  await expect(
    recipient.getByRole("heading", {
      name: "Synthetic Second Venue",
      exact: true,
    }),
  ).toHaveCount(0);
  for (const page of [owner, recipient]) {
    const stored = await page.evaluate(() =>
      JSON.stringify({
        local: { ...localStorage },
        session: { ...sessionStorage },
      }),
    );
    expect(stored).not.toContain(launch);
    expect(stored).not.toContain(recipientCredential);
  }
  await owner.close();
  await recipient.close();
  await foreign.close();
});

test("lost committed invitation response replays one client and requires explicit safe reissue before recipient claim", async ({
  browser,
  request,
  baseURL,
}) => {
  const owner = await browser.newPage({ baseURL });
  const recipient = await browser.newPage({ baseURL });
  const ownerCredential = await identity(request, "owner");
  const recipientCredential = await identity(request, "recipient");
  const clientName = "Synthetic Lost Invitation " + Date.now();
  const commands: { key: string; body: string | null }[] = [];
  let committed:
    | { id: string; clientId: string; invitationLink: string }
    | undefined;
  await owner.route(
    "**/api/platform/onboarding/invitations",
    async (route) => {
      commands.push({
        key: route.request().headers()["idempotency-key"],
        body: route.request().postData(),
      });
      if (commands.length === 1) {
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        committed = await response.json();
        return route.abort();
      }
      return route.continue();
    },
  );
  await open(owner, "/app?mode=platform-owner", ownerCredential);
  await owner.getByRole("button", { name: "Пригласить клиента" }).click();
  await owner.getByLabel("Название клиента или компании").fill(clientName);
  await owner.getByLabel("Имя получателя").fill("Synthetic lost recipient");
  await owner.getByRole("button", { name: "Создать ссылку" }).click();
  await expect(
    owner.getByText("Ответ сервера не получен, результат нужно проверить."),
  ).toBeVisible();
  await owner.goBack();
  await expect(
    owner.getByRole("heading", {
      name: "Управление платформой",
      exact: true,
    }),
  ).toBeVisible();
  await owner.goForward();
  await expect(owner.getByLabel("Название клиента или компании")).toHaveValue(
    clientName,
  );
  await expect(
    owner.getByRole("button", { name: "Создать ссылку" }),
  ).toBeDisabled();
  const replayResponse = owner.waitForResponse(
    (response) =>
      response.url().endsWith("/api/platform/onboarding/invitations") &&
      response.ok(),
  );
  await owner.getByRole("button", { name: "Проверить результат" }).click();
  const replay = await (await replayResponse).json();
  expect(commands).toHaveLength(2);
  expect(commands[0]).toEqual(commands[1]);
  expect(replay.id).toBe(committed!.id);
  expect(replay.clientId).toBe(committed!.clientId);
  expect(replay.invitationLink).toBeUndefined();
  expect(replay.token).toBeUndefined();
  await expect(owner).toHaveURL(new RegExp("screen=invitation&resource=" + replay.id + "(?:[&#]|$)"));
  await expect(
    owner.getByRole("heading", { name: "Ссылка не получена" }),
  ).toBeVisible();
  await expect(
    owner.getByRole("heading", { name: "Приглашение создано" }),
  ).toHaveCount(0);
  await expect(
    owner.getByRole("button", { name: "Скопировать ссылку" }),
  ).toHaveCount(0);
  await owner.getByRole("button", { name: "Открыть приглашение" }).click();
  const oldLaunch = new URL(committed!.invitationLink).searchParams.get(
    "startapp",
  )!;
  owner.once("dialog", (dialog) => dialog.accept());
  const reissueResponse = owner.waitForResponse(
    (response) => response.url().endsWith("/reissue") && response.ok(),
  );
  await owner.getByRole("button", { name: "Выпустить новую ссылку" }).click();
  const reissued = await (await reissueResponse).json();
  expect(reissued.id).not.toBe(committed!.id);
  expect(reissued.clientId).toBe(committed!.clientId);
  await expect(
    owner.getByRole("heading", { name: "Приглашение создано" }),
  ).toBeVisible();
  const newLink = new URL(await owner.getByLabel("Ссылка приглашения").inputValue());
  expect(newLink.origin).toBe("https://t.me");
  expect(newLink.pathname).toBe("/synthetic_bot");
  const newLaunch = newLink.searchParams.get("startapp")!;
  expect(newLaunch).toMatch(/^ci_[A-Za-z0-9_-]{43}$/);
  expect(newLaunch).not.toBe(oldLaunch);
  const stale = await request.post(
    "/api/client/invitations/" + committed!.id + "/claim",
    {
      headers: {
        "X-Telegram-Init-Data": recipientCredential,
        "Idempotency-Key": "synthetic-old-claim-" + committed!.id,
      },
      data: { token: oldLaunch.slice(3), expectedVersion: "1" },
    },
  );
  expect(stale.status()).toBe(404);
  const oldStatus = await request.get(
    "/api/platform/onboarding/invitations/" + committed!.id,
    {
      headers: { "X-Telegram-Init-Data": ownerCredential },
    },
  );
  expect((await oldStatus.json()).status).toBe("revoked");
  const client = await request.get(
    "/api/platform/onboarding/clients/" + committed!.clientId,
    {
      headers: { "X-Telegram-Init-Data": ownerCredential },
    },
  );
  expect(
    (await client.json()).invitations
      .map((item: { id: string }) => item.id)
      .sort(),
  ).toEqual([committed!.id, reissued.id].sort());
  await open(
    recipient,
    "/app",
    await identity(request, "recipient", newLaunch),
  );
  await expect(
    recipient.getByRole("heading", { name: "Приглашение клиента" }),
  ).toBeVisible();
  await recipient
    .getByRole("button", { name: "Принять приглашение" })
    .click();
  await selectSpace(recipient, clientName);
  await expect(
    recipient.getByText("Для создания нового заведения владелец платформы должен подтвердить владельца бизнеса."),
  ).toBeVisible();
  await expect(recipient.getByRole("button", { name: "Создать заведение" })).toHaveCount(0);
  for (const page of [owner, recipient]) {
    const storage = await page.evaluate(() =>
      JSON.stringify({
        local: { ...localStorage },
        session: { ...sessionStorage },
      }),
    );
    expect(storage).not.toContain(oldLaunch);
    expect(storage).not.toContain(newLaunch);
    expect(storage).not.toContain(ownerCredential);
    expect(storage).not.toContain(recipientCredential);
    expect(page.url()).not.toContain(newLaunch);
  }
  await owner.close();
  await recipient.close();
});

test("cabinet layout zones finance modules persist and clear revoked access", async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(90000);
  const ownerCredential = await identity(request, "owner");
  const credential = await identity(request, "recipient");
  const foreignCredential = await identity(request, "foreign");
  const command = async (path: string, data: unknown, who = credential) => {
    const response = await request.post(path, {
      headers: {
        "X-Telegram-Init-Data": who,
        "Idempotency-Key": "layout-browser-" + crypto.randomUUID(),
      },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const history = await request.get(
    "/fixture/historical-clubs/layout-" + browser.browserType().name(),
  );
  expect(history.ok()).toBe(true);
  const { clientId, clientName, clubs: [profile] } = await history.json();
  const page = await browser.newPage({
    baseURL,
    viewport: { width: 390, height: 844 },
  });
  const paths: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname.startsWith("/api/"))
      paths.push(new URL(req.url()).pathname);
  });
  await page.goto("/app");
  await open(page, "/app?mode=cabinet", credential);
  const availableContext = await (
    await request.get("/api/client/context", {
      headers: { "X-Telegram-Init-Data": credential },
    })
  ).json();
  if (availableContext.clients.length > 1) {
    const organization = page.getByRole("button").filter({
      has: page.getByText(clientName, { exact: true }),
    });
    await expect(organization).toBeVisible();
    await organization.click();
  }
  const clubButton = page.getByRole("button", {
    name: /Layout acceptance club/,
  });
  const clubProfile = page.getByRole("heading", {
    name: "Layout acceptance club",
    exact: true,
  });
  await expect(clubProfile.or(clubButton)).toBeVisible();
  if (await clubButton.isVisible()) await clubButton.click();
  await page
    .getByRole("button", { name: "Открыть проверку готовности", exact: true })
    .click();
  const setup = page.getByRole("region", { name: "Подготовка клуба" });
  await expect(
    setup.getByText("Добавьте зал и загрузите его схему."),
  ).toBeVisible();
  await expect(
    setup.getByText("Сформировано ближайших ночей: 0 из 0."),
  ).toBeVisible();
  await setup.getByRole("button", { name: "Залы и столы", exact: true }).click();
  await expect(page.getByLabel("JSON схемы")).toHaveCount(0);
  await page.getByLabel("Название", { exact: true }).fill("Основной зал");
  await page.getByRole("button", { name: "Создать", exact: true }).click();
  await expect(page.getByText("Основной зал", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Редактировать", exact: true })
    .click();
  const rename = page.locator(".client-hall-card").getByRole("form", {
    name: "Редактирование названия зала",
  });
  await rename.getByLabel("Название зала").fill("Первый зал");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByText("Первый зал", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Открыть зал", exact: true })
    .click();
  await page.getByRole("button", { name: "Добавить столы" }).click();
  await page.getByLabel("Номер нового стола").fill("1");
  await page.getByLabel('Минимальный депозит за стол, ₽').fill('0');
  await page
    .getByRole("button", { name: "Создать стол", exact: true })
    .click();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    "base64",
  );
  const uploadPlan = page.getByLabel("Загрузить схему", { exact: true });
  await expect(uploadPlan).toBeEnabled();
  await uploadPlan.setInputFiles({
    name: "plan.png",
    mimeType: "image/png",
    buffer: png,
  });
  const image = page.getByTestId("hall-plan-image");
  await expect(image).toBeVisible();
  await expect
    .poll(() =>
      image.evaluate((img) => (img as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  const stage = page.getByTestId("hall-plan-stage");
  await stage.click({ position: { x: 150, y: 90 } });
  await page.getByRole("button", { name: /Разместить №1/ }).click();
  await page.getByRole("button", { name: /#1 ·/ }).click();
  await expect(page.getByLabel("Номер", { exact: true })).toHaveValue("1");
  await page.getByLabel("Название", { exact: true }).fill("У окна");
  await page.getByLabel("Вместимость").fill("6");
  await page
    .getByRole("button", { name: "Сохранить и завершить", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "#1 · У окна" }),
  ).toBeVisible();
  const layoutPath = "/api/client/clubs/" + profile.id + "/layout";
  const readLayout = async () => {
    const response = await request.get(layoutPath, {
      headers: { "X-Telegram-Init-Data": credential },
    });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const placed = (await readLayout()).halls[0].tables[0];
  expect(typeof placed.x).toBe("number");
  expect(typeof placed.y).toBe("number");
  const zones = page.getByRole("region", { name: "Зоны зала" });
  await zones.getByLabel("Новая зона").fill("Балкон");
  await zones.getByRole("button", { name: "Добавить зону" }).click();
  await expect(zones.getByLabel("Название зоны «Балкон»")).toBeVisible();
  await zones.getByLabel("Название зоны «Балкон»").fill("Терраса");
  await zones
    .locator("form")
    .filter({ has: page.getByLabel("Название зоны «Балкон»") })
    .getByRole("button", { name: "Сохранить название зоны" })
    .click();
  await expect(zones.getByLabel("Название зоны «Терраса»")).toHaveValue(
    "Терраса",
  );
  await zones
    .getByLabel("Зона стола 1 · У окна")
    .selectOption({ label: "Терраса" });
  const draftZone = zones.getByLabel(/^Название зоны/).first();
  const originalZoneName = await draftZone.inputValue();
  const draftZoneForm = zones.locator("form").filter({
    has: page.getByLabel("Название зоны «" + originalZoneName + "»", {
      exact: true,
    }),
  });
  await draftZone.fill("Несохранённая зона A");
  const zoneCommands: { key: string | undefined; body: string | null }[] = [];
  await page.route(
    "**/api/client/clubs/" + profile.id + "/halls/*/zones",
    async (route) => {
      zoneCommands.push({
        key: route.request().headers()["idempotency-key"],
        body: route.request().postData(),
      });
      if (zoneCommands.length === 1) {
        const committed = await route.fetch();
        expect(committed.ok()).toBe(true);
        return route.abort();
      }
      return route.continue();
    },
  );
  await zones.getByLabel("Новая зона").fill("Зона B после повтора");
  await zones.getByRole("button", { name: "Добавить зону" }).click();
  await page
    .getByRole("button", { name: "Повторить ту же операцию" })
    .click();
  await expect(
    zones.getByLabel("Название зоны «Зона B после повтора»"),
  ).toBeVisible();
  await expect(draftZone).toHaveValue("Несохранённая зона A");
  await expect(
    zones.getByLabel("Зона стола 1 · У окна").locator("option:checked"),
  ).toHaveText("Терраса");
  await expect(zones.getByLabel("Новая зона")).toHaveValue("");
  await expect(draftZoneForm.getByRole("status")).toHaveCount(0);
  expect(zoneCommands).toHaveLength(2);
  expect(zoneCommands[1]).toEqual(zoneCommands[0]);
  await draftZoneForm
    .getByRole("button", { name: "Отменить изменения" })
    .click();
  await expect(draftZone).toHaveValue(originalZoneName);
  // The other draft still has its pre-B version; rereading does not rebase it.
  await zones.getByRole("button", { name: "Сохранить зону стола 1" }).click();
  const assignment = zones
    .locator("form")
    .filter({ has: page.getByLabel("Зона стола 1 · У окна") });
  await expect(assignment.getByRole("alert")).toContainText("Зал изменён");
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Загрузить актуальные данные" })
    .click();
  await expect(
    zones.getByLabel("Зона стола 1 · У окна").locator("option:checked"),
  ).toHaveText("Терраса");
  await assignment
    .getByRole("button", { name: "Отменить изменения" })
    .click();
  await zones
    .getByLabel("Зона стола 1 · У окна")
    .selectOption({ label: "Терраса" });
  await zones.getByRole("button", { name: "Сохранить зону стола 1" }).click();
  await expect(
    zones.getByRole("button", { name: "Сохранить зону стола 1" }),
  ).toBeDisabled();
  await expect(
    zones.getByRole("button", { name: "Удалить зону «Терраса»" }),
  ).toBeDisabled();
  const originalLayout = await readLayout();
  const savedHall = originalLayout.halls[0];
  const terrace = savedHall.zones.find(({ name }: { name: string }) => name === "Терраса");
  expect(terrace).toBeDefined();
  const savedPosition = { id: placed.id, zoneId: terrace.id, x: placed.x, y: placed.y };
  expect(savedHall.tables[0]).toMatchObject(savedPosition);
  const marker = page.locator('[data-testid^="table-marker-"]');
  await expect(marker).toBeVisible();
  await page.getByRole("button", { name: "Загрузить актуальные данные" }).click();
  await expect(marker).toBeVisible();
  expect((await readLayout()).halls[0].tables[0]).toMatchObject(savedPosition);
  await marker.click();
  await expect(page.getByLabel("Вместимость")).toHaveValue("6");
  await marker.scrollIntoViewIfNeeded();
  const markerBox = await marker.boundingBox();
  const movedResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      /\/tables\/[1-9][0-9]*$/.test(new URL(response.url()).pathname) &&
      response.ok(),
    { timeout: 5000 },
  );
  await page.mouse.move(
    markerBox!.x + markerBox!.width / 2,
    markerBox!.y + markerBox!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    markerBox!.x + markerBox!.width / 2 + 15,
    markerBox!.y + markerBox!.height / 2 + 10,
    { steps: 4 },
  );
  await page.mouse.up();
  const moved = await (await movedResponse).json();
  expect(moved.halls[0].tables[0].x).not.toBe(
    originalLayout.halls[0].tables[0].x,
  );
  const before = await (
    await request.get(layoutPath, {
      headers: { "X-Telegram-Init-Data": credential },
    })
  ).json();
  expect(before.halls).toHaveLength(1);
  expect(before.halls[0].tables[0]).toMatchObject({
    tableNumber: 1,
    label: "У окна",
    capacity: 6,
  });
  expect(before.halls[0].tables[0].x).toBe(moved.halls[0].tables[0].x);
  expect(before.halls[0].tables[0].x).toBeGreaterThanOrEqual(0);
  expect(before.halls[0].tables[0].x).toBeLessThanOrEqual(1);
  const nativeBack = () =>
    page.evaluate(() => {
      const telegram = window as unknown as {
        Telegram: { WebView: { receiveEvent: (event: string) => void } };
      };
      telegram.Telegram.WebView.receiveEvent("back_button_pressed");
    });
  const revisitReadiness = async () => {
    await expect(page.getByRole("heading", { name: "Управление клубом", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Проверка готовности", exact: true }).click();
  };
  await page.getByLabel("Название", { exact: true }).fill("Несохранённое");
  page.once("dialog", (dialog) => dialog.dismiss());
  await nativeBack();
  await expect(page.getByLabel("Название", { exact: true })).toHaveValue(
    "Несохранённое",
  );
  await page.getByLabel("Название", { exact: true }).fill("У окна");
  await nativeBack();
  await expect(
    page.getByRole("button", { name: "Открыть зал" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Назад", exact: true }).click();
  await revisitReadiness();
  await expect(
    page.getByRole("heading", {
      name: "Проверка готовности",
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Залы и столы", exact: true }).click();
  await page.getByRole("button", { name: "Открыть зал" }).click();
  await expect(marker).toBeVisible();
  await expect(zones.getByLabel("Зона стола 1 · У окна").locator("option:checked")).toHaveText("Терраса");
  expect((await readLayout()).halls[0].tables[0]).toMatchObject({
    ...savedPosition, x: moved.halls[0].tables[0].x, y: moved.halls[0].tables[0].y,
  });
  await page.getByRole("button", { name: "#1 · У окна" }).click();
  await expect(page.getByLabel("Вместимость")).toHaveValue("6");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  const removedResponse = page.waitForResponse(
    (response) => response.url().endsWith("/plan/remove") && response.ok(),
  );
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Удалить изображение схемы" })
    .click();
  const removed = await (await removedResponse).json();
  expect(removed.halls[0].plan).toBeNull();
  expect(removed.halls[0].tables).toEqual(before.halls[0].tables);
  await expect(image).toHaveCount(0);
  await expect(uploadPlan).toBeEnabled();
  await uploadPlan.setInputFiles({
    name: "restored.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(image).toBeVisible();
  expect(paths.some((path) => path.startsWith("/api/admin/"))).toBe(false);
  const calendarPath = `/api/client/clubs/${profile.id}/calendar`;
  const headers = { "X-Telegram-Init-Data": credential };
  const calendar = await (
    await request.get(calendarPath, { headers })
  ).json();
  const savedCalendar = await request.patch(calendarPath, {
    headers: {
      ...headers,
      "Idempotency-Key": "preview-browser-" + crypto.randomUUID(),
    },
    data: {
      expectedVersion: calendar.version,
      timezone: calendar.timezone,
      weekly: [],
      holidays: [],
      exceptions: [
        {
          date: "2090-11-06",
          mode: "open",
          open: "22:00",
          close: "04:00",
          nextDay: true,
        },
      ],
    },
  });
  expect(savedCalendar.ok(), await savedCalendar.text()).toBe(true);
  const night = (await savedCalendar.json()).nights[0];
  expect(night.nightId).toMatch(/^[1-9][0-9]*$/);
  await page.getByRole("button", { name: "Назад", exact: true }).click();
  await page.getByRole("button", { name: "Назад", exact: true }).click();
  await revisitReadiness();
  const availability = page.waitForResponse((response) =>
    new URL(response.url()).pathname.includes(
      `/booking-preview/nights/${night.nightId}/halls/`,
    ),
  );
  await page
    .getByRole("button", { name: "Гостевой предпросмотр", exact: true })
    .click();
  const snapshot = await availability;
  expect(snapshot.ok()).toBe(true);
  const availabilityView = await snapshot.json();
  expect(availabilityView.nightId).toBe(night.nightId);
  expect(availabilityView.tables).toContainEqual(
    expect.objectContaining({
      status: "UNAVAILABLE",
      reason: "BOOKING_TABLE_INACTIVE",
    }),
  );
  await expect(page.getByText(/Снимок на/)).toBeVisible();
  await page.getByRole("button", { name: /#1 · У окна.*Недоступен/ }).click();
  await expect(page.getByText("Стол отключён для продаж.")).toBeVisible();
  await page.getByRole("button", { name: "Назад", exact: true }).click();
  await revisitReadiness();
  await page
    .getByRole("button", { name: "Залы и столы", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Открыть зал", exact: true })
    .click();
  await expect(image).toBeVisible();
  await expect(zones.getByLabel("Название зоны «Терраса»")).toHaveValue(
    "Терраса",
  );
  const zoneSelection = await zones
    .getByLabel("Зона стола 1 · У окна")
    .inputValue();
  expect(zoneSelection).toBe(before.halls[0].tables[0].zoneId);
  await nativeBack();
  await page.getByRole("button", { name: "Назад", exact: true }).click();
  await revisitReadiness();
  await setup
    .getByRole("button", { name: "Финансовые настройки", exact: true })
    .click();
  const bracelets = page.getByRole("region", { name: "Типы браслетов" });
  const categories = page.getByRole("region", { name: "Категории выручки" });
  const articles = page.getByRole("region", { name: "Статьи выручки" });
  await bracelets
    .getByRole("button", { name: "Добавить тип браслета" })
    .click();
  await bracelets
    .getByLabel("Название", { exact: true })
    .fill("Браслет владельца");
  await bracelets.getByLabel("Порядок отображения").fill("2");
  await bracelets
    .getByRole("button", { name: "Сохранить настройку" })
    .click();
  await expect(
    bracelets.getByRole("heading", { name: "Браслет владельца" }),
  ).toBeVisible();
  await categories
    .getByRole("button", { name: "Добавить категорию", exact: true })
    .click();
  await categories
    .getByLabel("Название", { exact: true })
    .fill("Услуги клуба");
  await categories
    .getByRole("button", { name: "Сохранить настройку" })
    .click();
  await expect(
    categories.getByRole("heading", { name: "Услуги клуба" }),
  ).toBeVisible();
  await articles
    .getByRole("button", { name: "Добавить статью", exact: true })
    .click();
  await articles
    .getByLabel("Название", { exact: true })
    .fill("Входные билеты");
  await articles
    .getByLabel("Категория выручки")
    .selectOption({ label: "Услуги клуба" });
  await articles.getByLabel("Источник показателя для новых смен").selectOption("MANUAL");
  await articles.getByLabel("Включать в общую выручку").check();
  await articles.getByLabel("Показывать отдельно").check();
  const captureConfiguration = async (name: string, control: Locator) => {
    for (const colorScheme of ["light", "dark"] as const) {
      await telegramTheme(page, colorScheme);
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeVisible();
      expect(await contrast(control)).toBeGreaterThanOrEqual(4.5);
      expect(
        await contrast(page.locator(".client-cabinet")),
      ).toBeGreaterThanOrEqual(4.5);
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(
        44,
      );
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: test
          .info()
          .outputPath(`owner-config-${name}-${colorScheme}.png`),
      });
    }
  };
  for (const colorScheme of ["light", "dark"] as const) {
    await telegramTheme(page, colorScheme);
    const category = articles.getByLabel("Категория выручки");
    expect((await category.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await contrast(category)).toBeGreaterThanOrEqual(4.5);
  }
  await captureConfiguration(
    "finance",
    articles.getByRole("button", { name: "Сохранить настройку" }),
  );
  await articles.getByRole("button", { name: "Сохранить настройку" }).click();
  await expect(
    articles.getByText(/Ручное денежное поступление.*Входит в выручку новой смены.*Показывается отдельно/),
  ).toBeVisible();
  await nativeBack();
  await revisitReadiness();
  await setup
    .getByRole("button", { name: "Финансовые настройки", exact: true })
    .click();
  await expect(
    bracelets.getByRole("heading", { name: "Браслет владельца" }),
  ).toBeVisible();
  await articles
    .getByRole("button", { name: "Изменить Входные билеты" })
    .click();
  await expect(
    articles.getByLabel("Категория выручки").locator("option:checked"),
  ).toHaveText("Услуги клуба");
  await expect(articles.getByLabel("Включать в общую выручку")).toBeChecked();
  await expect(articles.getByLabel("Показывать отдельно")).toBeChecked();
  await expect(articles.getByLabel("Источник показателя для новых смен")).toHaveValue("MANUAL");
  await articles.getByRole("button", { name: "Отменить изменения" }).click();
  await page.getByRole("button", { name: "Назад", exact: true }).click();
  await revisitReadiness();
  await setup
    .getByRole("button", { name: "Настройки модулей", exact: true })
    .click();
  await page
    .getByLabel("Ранний приход · минут после начала ночи")
    .fill("180");
  await captureConfiguration(
    "modules",
    page.getByRole("button", { name: "Сохранить правило" }),
  );
  await page.getByRole("button", { name: "Сохранить правило" }).click();
  await expect(
    page.getByText("Сохранено: 180 мин после начала ночи."),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Музыка", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/Нет настройки включения музыки для клуба/),
  ).toBeVisible();
  await nativeBack();
  await revisitReadiness();
  await setup
    .getByRole("button", { name: "Настройки модулей", exact: true })
    .click();
  await expect(
    page.getByLabel("Ранний приход · минут после начала ночи"),
  ).toHaveValue("180");
  await page
    .getByRole("button", { name: "Назад к настройкам", exact: true })
    .click();
  await revisitReadiness();
  await expect(
    setup.getByText(/Типов браслетов: 1. Активных статей: 1/),
  ).toBeVisible();
  await expect(
    setup.getByText(
      "Клуб не опубликован в гостевой витрине",
    ),
  ).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await telegramTheme(page, colorScheme);
    await setup
      .getByRole("heading", { name: "Финансовый шаблон", exact: true })
      .scrollIntoViewIfNeeded();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: test.info().outputPath(`owner-config-setup-${colorScheme}.png`),
      fullPage: true,
    });
  }
  expect(paths.some((path) => path.startsWith("/api/admin/"))).toBe(false);
  for (const suffix of ["/finance/template", "/modules-settings"]) {
    const foreignConfig = await request.get(
      `/api/client/clubs/${profile.id}${suffix}`,
      {
        headers: { "X-Telegram-Init-Data": foreignCredential },
      },
    );
    expect(foreignConfig.status()).toBe(404);
  }
  await setup
    .getByRole("button", { name: "Залы и столы", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Открыть зал", exact: true })
    .click();
  await expect(image).toBeVisible();
  const foreign = await request.get(layoutPath, {
    headers: { "X-Telegram-Init-Data": foreignCredential },
  });
  expect(foreign.status()).toBe(404);
  const clientResponse = await request.get(
    "/api/platform/onboarding/clients/" + clientId,
    { headers: { "X-Telegram-Init-Data": ownerCredential } },
  );
  const detail = await clientResponse.json();
  const member = detail.members.find(
    (item: { active: boolean }) => item.active,
  );
  await command(
    "/api/platform/onboarding/clients/" +
      clientId +
      "/members/" +
      member.userId +
      "/revoke",
    { expectedVersion: member.version },
    ownerCredential,
  );
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(
    page.getByRole("heading", { name: /^Доступ(?: к клубу)? утрачен$/ }),
  ).toBeVisible();
  await expect(image).toHaveCount(0);
  await expect(page.getByRole("button", { name: "#1 · У окна" })).toHaveCount(
    0,
  );
  expect(
    (await request.get(layoutPath, { headers })).status(),
  ).toBe(404);
  await page.close();
});
