import { expect, test, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  mockManagerLayout,
  mockAdminOps, mockBorrowerEncryptionMode, mockSystemStatus, mockUnauthenticatedSession,
  navigateApp, seedCookieConsent, setIndividualAccountSession, setWorkspaceAdminSession,
} from "./helpers/testHarness";

// Zoomed CSS dimensions are fractional in Chromium (e.g. 63.9931px for 64px).
function expectSize(element: Locator, dimension: "width" | "height", pixels: number) {
  return expect.poll(() => element.evaluate((node, key) =>
    parseFloat(getComputedStyle(node)[key]), dimension)).toBeCloseTo(pixels, 1);
}

test.beforeEach(async ({page, baseURL}) => {
  await seedCookieConsent(page, baseURL);
  await mockSystemStatus(page);
  await mockUnauthenticatedSession(page);
  await mockAdminOps(page);
  await mockManagerLayout(page);
  await mockBorrowerEncryptionMode(page);
  await page.route("**/rest/v1/**", route => route.fulfill({json:[]}));
  await page.route(/\/functions(?:\/v1)?\/admin-(?:item|borrower)-mutate/, route => route.fulfill({json:{data:[]}}));
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("itemtraxx:onboarding:v1:workspace_admin", new Date().toISOString()));
  await setWorkspaceAdminSession(page);
  await navigateApp(page, "/admin");
  await expect(page.getByRole("heading", {name:"Workspace overview"})).toBeVisible();
});

test("collapsed navigation keeps its position through hover, route changes and search", async ({page}) => {
  const sidebar = page.locator(".mgr-side");
  const items = sidebar.getByRole("link", {name:"Items", exact:true});
  const top = (await items.boundingBox())!.y;
  await sidebar.getByRole("button", {name:"Toggle sidebar"}).click();
  await page.mouse.move(600, 400);
  await expectSize(sidebar, "width", 64);
  expect((await items.boundingBox())!.y).toBeCloseTo(top, 0);
  await items.hover();
  await expectSize(sidebar, "width", 242);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/workspace\/admin\/Items\.vue(?:\?.*)?$/, async route => {
    await pending;
    await route.continue();
  }, { times: 1 });
  try {
    await items.click();
    const overlay = page.locator(".page-loading-overlay");
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveCSS("left", "242px");
    await expectSize(sidebar, "width", 242);
  } finally {
    release();
  }
  await expect(page.getByRole("heading", {name:"Items", exact:true})).toBeVisible();
  await expectSize(sidebar, "width", 242);
  await page.mouse.move(600, 400);
  await expectSize(sidebar, "width", 64);
  await page.keyboard.press("Control+k");
  await expectSize(sidebar, "width", 242);
  await expect(sidebar.getByRole("textbox")).toBeFocused();
  await page.keyboard.type("borrowers");
  await expect(sidebar.getByRole("link",{name:"Borrowers",exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  await expectSize(sidebar, "width", 64);
});

test("admin hover preserves dividers, button bounds and keyboard focus", async ({page}) => {
  const sidebar = page.locator(".mgr-side");
  const search = sidebar.getByRole("button", { name: "Search", exact: true });
  const account = sidebar.getByRole("button", { name: "Account menu" });
  const crumb = page.locator(".mgr-header > a");
  for (const control of [account, search, crumb]) {
    const bounds = await control.boundingBox();
    const border = await control.evaluate(el => getComputedStyle(el).borderTopColor);
    await control.hover();
    await expect(control).toHaveCSS("background-color", "rgba(22, 22, 33, 0.035)");
    await expect(control).toHaveCSS("border-top-color", border);
    await expect(control).toHaveCSS("text-decoration-line", "none");
    expect(await control.boundingBox()).toEqual(bounds);
  }
  await sidebar.getByRole("button", {name:"Toggle sidebar"}).click();
  await page.keyboard.press("Tab");
  await expect(search).toBeFocused();
  await expect(search).toHaveCSS("outline-offset", "1px");
  await page.mouse.move(600, 400);
  await expectSize(sidebar, "width", 242);
  await search.press("Tab");
  await expectSize(sidebar, "width", 242);
});

test("sidebar dialogs include padding in their width and keep leading icons on the left", async ({page}) => {
  const popup = page.getByRole("dialog");
  for (const name of ["Account menu", "More tools", "Archives"]) {
    await page.getByRole("button", {name, exact:true}).click();
    await expect(popup).toBeVisible();
    expect((await popup.boundingBox())!.width).toBeCloseTo(430, 0);
    const links = popup.getByRole("link");
    await expect(links.first()).toBeVisible();
    for (const link of await links.all()) {
      const icon = await link.locator("svg").first().boundingBox();
      expect(icon!.x - (await link.boundingBox())!.x).toBeCloseTo(10, 0);
    }
    await popup.getByRole("button", {name:"Close"}).click();
  }
});

test("quick access borrower fields and tools on a phone", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("button", {name:"Add borrower",exact:true}).click();
  const dialog = page.getByRole("dialog", {name:"Add borrower"});
  await expect(dialog).toBeVisible();
  const first = await dialog.getByLabel("First Name").boundingBox();
  const last = await dialog.getByLabel("Last Name",{exact:true}).boundingBox();
  expect(first!.y).toEqual(last!.y);
  expect(last!.x).toBeGreaterThan(first!.x);
  const id = dialog.getByLabel("Borrower ID");
  const top = (await id.boundingBox())!.y;
  await dialog.getByText("Single name").click();
  await dialog.getByLabel("Name / Identifier").fill("Media cart");
  await dialog.getByRole("button",{name:/Specific Tenant Accounts/}).click();
  expect((await id.boundingBox())!.y).toEqual(top);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await dialog.getByRole("button",{name:"Cancel"}).click();
  await expect(page).toHaveURL(/\/admin$/);
  await page.getByRole("button",{name:"Open navigation"}).click();
  await page.getByRole("navigation").getByRole("button",{name:"Export"}).click();
  const picker = page.getByRole("dialog", {name:"Export"});
  await picker.getByRole("button",{name:"PDF"}).click();
  await picker.getByRole("combobox").selectOption({label:"Item logs"});
  await expect(page).toHaveURL(/logs\?export=1/);
  await expect(picker.getByRole("button",{name:"PDF"})).toHaveAttribute("aria-pressed","true");
  await picker.getByRole("button",{name:"Close"}).click();
  await expect(page).toHaveURL(/\/admin$/);
});

test("barcode previews deduplicate codes and clear on edit", async ({ page }) => {
  await page.getByRole("navigation").getByRole("link", { name: "Barcode generator" }).click();
  const input = page.getByLabel("Barcodes · one per line");
  const download = page.getByRole("button", {name:"Download PDF"});
  await expect(download).toBeDisabled();
  await input.fill("ITEM-1\nITEM-1\nITEM-2");
  await page.getByRole("button", {name:"Generate labels"}).click();
  await expect(page.locator(".label-preview figure svg")).toHaveCount(2);
  await expect(download).toBeEnabled();
  await input.fill("ITEM-3");
  await expect(download).toBeDisabled();
  await expect(page.locator(".label-preview figure")).toHaveCount(0);
});

test("organization settings describe the current overdue notification behavior", async ({ page }) => {
  await navigateApp(page, "/settings/organization");
  await expect(page.getByLabel("Checkout due limit (hours)")).toBeVisible();
  await expect(page.getByText(/the bell shows the overdue count/)).toBeVisible();
});

test("CSV import keeps the first valid barcode and reports skipped duplicates", async ({ page }) => {
  await navigateApp(page, "/admin/item-import");
  const submitted: unknown[] = [];
  await page.route(/\/functions(?:\/v1)?\/admin-ops(?:\?.*)?$/, async route => {
    const body = route.request().postDataJSON();
    if (body.action !== "bulk_import_items") return route.fallback();
    submitted.push(body.payload.rows);
    await route.fulfill({ json: { data: { inserted: 2, skipped: 0, inserted_items: [], skipped_rows: [] } } });
  });
  const rows = [
    "name,barcode,serial_number,notes",
    "Incomplete,",
    "Bad serial,abc," + "S".repeat(65),
    '"Camera, HD", ABC ,SN1,"Room 1, shelf 2"',
    "Duplicate,abc",
    "Tripod,001",
  ];
  await page.getByLabel("Import CSV file").setInputFiles({
    name: "items.csv", mimeType: "text/csv", buffer: Buffer.from("\uFEFF" + rows.join("\r\n")),
  });
  await expect(page.getByLabel("CSV rows")).toHaveValue(/Tripod,001/);
  await page.getByRole("button", { name: "Parse rows" }).click();
  await expect(page.getByText("2 ready · 3 skipped")).toBeVisible();
  await expect(page.getByText("Row 5 · abc — Duplicate barcode in import.")).toBeVisible();
  await expect(page.getByText("Row 3 · abc — Serial number cannot exceed 64 characters.")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Parse Validation Report" }).click();
  const report = await download;
  const content = await readFile(await report.path(), "utf8");
  expect(content.split("\n")).toEqual([
    "row,barcode,reason",
    "2,(blank),Barcode is required.",
    "3,abc,Serial number cannot exceed 64 characters.",
    "5,abc,Duplicate barcode in import.",
  ]);
  await page.getByRole("button", { name: "Step 3: Import rows" }).click();
  await expect(page.getByRole("heading", { name: "Import Result" })).toBeVisible();
  expect(submitted).toEqual([[
    { name: "Camera, HD", barcode: "ABC", serial_number: "SN1", notes: "Room 1, shelf 2" },
    { name: "Tripod", barcode: "001" },
  ]]);
});

test("item exports keep notes and status separate and report original rows for server skips", async ({ page }) => {
  await navigateApp(page, "/admin/item-import");
  const submitted: unknown[] = [];
  await page.route(/\/functions(?:\/v1)?\/admin-ops(?:\?.*)?$/, async route => {
    const body = route.request().postDataJSON();
    if (body.action !== "bulk_import_items") return route.fallback();
    submitted.push(body.payload.rows);
    await route.fulfill({ json: { data: {
      inserted: 1, skipped: 1, inserted_items: [],
      skipped_rows: [{ barcode: "ITX-2", reason: "Barcode already exists." }],
    } } });
  });
  await page.getByLabel("CSV rows").fill([
    "name,barcode,serial_number,status,notes,tenant_accounts",
    'Tripod,ITX-1,S1,In repair,"Studio, A",All',
    "",
    "Missing code,",
    "Camera,ITX-2,,available,,staff@example.test",
  ].join("\n"));
  await page.getByRole("button", { name: "Parse rows" }).click();
  await expect(page.getByRole("cell", { name: "In repair" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Studio, A", exact: true })).toBeVisible();
  await expect(page.getByText(/Account access is not imported/)).toBeVisible();
  await page.getByRole("button", { name: "Step 3: Import rows" }).click();
  await expect(page.getByText("Row 5 · ITX-2 — Barcode already exists.")).toBeVisible();
  expect(submitted).toEqual([[
    { name: "Tripod", barcode: "ITX-1", serial_number: "S1", status: "in_repair", notes: "Studio, A" },
    { name: "Camera", barcode: "ITX-2", status: "available" },
  ]]);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download Import Validation Report" }).click();
  expect(await readFile(await (await download).path(), "utf8")).toBe("row,barcode,reason\n5,ITX-2,Barcode already exists.");
});

test("CSV replacement immediately clears stale rows even when reading fails", async ({ page }) => {
  await navigateApp(page, "/admin/item-import");
  const csv = page.getByLabel("CSV rows");
  const parse = page.getByRole("button", { name: "Parse rows" });
  const submit = page.getByRole("button", { name: "Step 3: Import rows" });
  await csv.fill("Camera,001");
  await parse.click();
  await expect(submit).toBeEnabled();

  await page.evaluate(() => {
    const original = File.prototype.text;
    File.prototype.text = function () {
      File.prototype.text = original;
      return new Promise<string>((_, reject) => {
        window.addEventListener("fail-file-read", () => reject(new Error("Read failed")), { once: true });
      });
    };
  });
  const file = page.getByLabel("Import CSV file");
  await file.setInputFiles({ name: "replacement.csv", mimeType: "text/csv", buffer: Buffer.from("Tripod,002") });
  await expect(submit).toHaveCount(0);
  await expect(csv).toHaveValue("");
  await expect(page.getByRole("button", { name: "Reading CSV..." })).toBeDisabled();
  await expect(file).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event("fail-file-read")));
  await expect(page.getByText("Unable to read CSV file.").filter({ visible: true })).toBeVisible();
  await expect(submit).toHaveCount(0);
  await expect(csv).toBeEditable();
  await csv.fill("name,sku\nTripod,002");
  await parse.click();
  await expect(page.getByText("Row 1 needs a barcode column.").filter({ visible: true })).toBeVisible();
  await expect(submit).toHaveCount(0);
  await file.setInputFiles({ name: "replacement.csv", mimeType: "text/csv", buffer: Buffer.from("Tripod,002") });
  await expect(csv).toHaveValue("Tripod,002");
  await parse.click();
  await expect(submit).toBeEnabled();
  await expect(page.getByRole("cell", { name: "Tripod" })).toBeVisible();
});

test("CSV preview blocks more than 1,000 eligible rows and clears the warning when corrected", async ({ page }) => {
  await navigateApp(page, "/admin/item-import");
  const csv = page.getByLabel("CSV rows");
  const parse = page.getByRole("button", { name: "Parse rows" });
  const submit = page.getByRole("button", { name: "Step 3: Import rows" });
  const items = Array.from({ length: 1000 }, (_, i) => "Camera,ITX-" + i).join("\n");
  await csv.fill(items + "\nTripod,ITX-1000");
  await parse.click();
  await expect(page.getByText(/1,001 items exceed the 1,000-item limit/)).toBeVisible();
  await expect(submit).toBeDisabled();
  await csv.fill(items + "\nDuplicate,itx-999");
  await expect(submit).toHaveCount(0);
  await expect(page.getByText(/exceed the 1,000-item limit/)).toHaveCount(0);
  await parse.click();
  await expect(page.getByText("1000 ready · 1 skipped")).toBeVisible();
  await expect(submit).toBeEnabled();
});

test("individual directories show loans and the admin pages fit a phone", async ({ page }, testInfo) => {
  await page.evaluate(() => localStorage.setItem("itemtraxx:onboarding:v1:individual_account", new Date().toISOString()));
  await setIndividualAccountSession(page);
  await page.route("**/rest/v1/**", route => {
    const table = new URL(route.request().url()).pathname.split("/").at(-1);
    const item = { id: "camera", name: "Sony a7 IV", barcode: "ITX-1048", status: "checked_out", checked_out_by: "b1" };
    const borrower = { id: "b1", username: "Maya Ellis", borrower_id: "1001" };
    return route.fulfill({json: table === "items" ? [item] : table === "borrowers" ? [borrower] : []});
  });
  for (const [path, title] of [
    ["", "My inventory"], ["/items", "Items"], ["/borrowers", "Borrowers"], ["/logs", "Item logs"],
    ["/return", "Quick return"], ["/item-status", "Item status"], ["/item-import", "Bulk item import"],
    ["/barcodes", "Barcode generator"], ["/settings", "Account settings"],
  ] as const) {
    await page.setViewportSize({width: 1440, height: 900});
    await navigateApp(page, "/account" + path);
    await expect(page.getByRole("heading", { name: title, exact: true, level: 1 })).toBeVisible();
    await expect(page.locator("html")).toHaveCSS("zoom", "1");
    if (path === "/items") {
      const add = page.getByRole("button", {name:"+ Add item"});
      await add.hover();
      await expect(add).toHaveCSS("opacity", "0.87");
      await expectSize(add, "height", 35);
      await add.click();
      const creation = page.getByRole("dialog", {name:"Add item"});
      await expect(creation.getByRole("button", {name:"Close"}).locator("svg")).toBeVisible();
      await expect(creation.locator("textarea")).toHaveCSS("border-radius", "7px");
      await expect(creation.locator(".form-help-row")).toHaveCSS("margin-top", "2px");
      await creation.getByRole("button", {name:"Close"}).click();
      const row = page.getByRole("row").filter({hasText:"Sony"});
      await expect(row.locator("td").first()).toHaveCSS("font-weight", "500");
      await expect(row.locator("td").nth(1)).toHaveCSS("font-weight", "400");
      await expect(row).toContainText("Maya Ellis");
      await row.click();
      const details = page.getByRole("dialog", {name:"Item details"});
      await expectSize(details, "width", 460);
      await details.getByRole("button", {name:"Return item"}).click();
      const confirm = page.getByRole("dialog", {name:"Return this item?"});
      await expect(confirm).toContainText("Maya Ellis");
      await page.keyboard.press("Escape");
      await expect(confirm).toHaveCount(0);
      await details.getByRole("button", {name:"Edit item"}).click();
      await expect(details.getByText(/Return this item to change its status/)).toBeVisible();
      await expectSize(details, "width", 460);
      await details.getByRole("button", {name:"Close",exact:true}).click();
    }
    if (path === "/borrowers") {
      await expect(page.getByRole("row").filter({hasText:"Maya"})).toContainText("1 item");
      await page.getByRole("button", {name:"+ Add borrower"}).click();
      const creation = page.getByRole("dialog", {name:"Add borrower"});
      await expect(creation.locator(".name-mode-track")).toHaveCSS("background-color", "rgba(27, 27, 37, 0.07)");
      await creation.getByRole("button", {name:"Close"}).click();
      expect((await page.locator(".manager").boundingBox())!.height).toBeGreaterThanOrEqual(899);
      expect((await page.locator(".mgr-side").boundingBox())!.width).toBeCloseTo(242, 1);
      await expectSize(page.getByRole("button", {name:"Toggle sidebar"}), "height", 32);
      await expect(page.locator(".mgr-search")).toHaveCSS("font-weight", "400");
      await expectSize(page.locator(".admin-toolbar-actions .button-primary"), "height", 35);
      await expectSize(page.locator(".admin-toolbar-actions button").first(), "height", 33);
      for (const row of await page.locator(".mgr-scroll .mgr-row:visible").all()) {
        await expectSize(row, "height", 35);
      }
    }
    if (path === "/settings") {
      await expect(page.getByText("Manage passkeys")).toBeVisible();
      await expect(page.locator(".offline-pack-preference-option.is-selected")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    }
    if (path === "/logs") await expect(page.getByRole("columnheader", { name: "Tenant Account" })).toHaveCount(0);
    if (path === "/item-status") {
      await page.getByRole("button", {name: "Status history"}).click();
      await expect(page.locator("#history")).toBeFocused();
    }
    if (process.env.ADMIN_SCREENSHOTS) await page.screenshot({ path: testInfo.outputPath(title + ".png") });
    await page.setViewportSize({width: 390, height: 844});
    await expect(page.locator("html")).toHaveCSS("zoom", "1");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), {message:title}).toBeLessThanOrEqual(390);
  }
});

test("directory loaders use text-sized bones without a shimmer", async ({page}) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/rest/v1/**", async route => {
    await pending;
    await route.fulfill({json: []});
  });
  try {
    await navigateApp(page, "/admin/borrowers");
    const cell = page.locator(".directory-list [data-boneyard-bone]").nth(4);
    await expect(cell).toBeVisible();
    await expect(page.locator(".directory-list [data-boneyard-bone]")).toHaveCount(6 * 4);
    await expect(page.locator(".directory-list .loading-head")).toContainText("Borrower ID");
    await expect.poll(() => cell.evaluate(node => {
      const line = getComputedStyle(node);
      return [Math.round(parseFloat(line.height)), line.animationDuration, line.animationDirection];
    })).toEqual([11, "1.25s", "alternate"]);
    await expect(cell.locator("div")).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.locator(".directory-list [data-boneyard-overlay]")).toHaveCount(0);
});

for (const directory of ["borrowers", "items"] as const) {
  test(`${directory} show one archive toast with a working, single-use undo`, async ({page}) => {
    const person = directory === "borrowers";
    const name = person ? "Maya Ellis" : "Sony camera";
    const row = person ? { id: "b1", username: name, borrower_id: "1001" }
      : { id: "c1", name, barcode: "CAM1", status: "available" };
    await page.route(`**/rest/v1/${directory}?**`, route => route.fulfill({json: [row]}));
    const actions: string[] = [];
    await page.route(/\/functions(?:\/v1)?\/admin-(?:item|borrower)-mutate/, route => {
      const { action } = route.request().postDataJSON();
      if (action === "delete" || action === "restore") actions.push(action);
      return route.fulfill({json:{data: action === "restore" ? row : []}});
    });
    await navigateApp(page, "/admin/" + directory);
    const record = page.getByRole("row").filter({hasText: name});
    await record.click();
    await page.getByRole("button", { name: person ? "Archive borrower" : "Archive item" }).click();
    await page.getByRole("button", {name:"Archive", exact:true}).click();
    const toast = page.locator(".toast");
    await expect(toast).toHaveCount(1);
    await expect(toast).toContainText(name);
    const undo = toast.getByRole("button", {name:"Undo"});
    await expect(undo).toBeVisible();
    await expect(toast).toHaveCSS("animation-delay", "0s, 8s");
    await expect(record).toHaveCount(0);
    if (person) {
      const shortcut = await undo.getAttribute("aria-keyshortcuts");
      expect(shortcut).toMatch(/^(Control|Meta)\+Z$/);
      await page.keyboard.press(shortcut!);
      await page.keyboard.press(shortcut!);
    } else {
      await undo.click();
    }
    await expect(record).toBeVisible();
    await expect(toast).toHaveCount(1);
    await expect(toast).toContainText("restored");
    await expect(undo).toHaveCount(0);
    expect(actions).toEqual(["delete", "restore"]);
  });
}

test("bulk archive undo only restores successful borrowers and leaves text undo alone", async ({page}) => {
  const rows = ["Maya", "Kai"].map((username,i) => ({id:"b"+i, borrower_id:String(i+1), username}));
  const restored: string[] = [];
  await page.route("**/rest/v1/borrowers?**", route => route.fulfill({json:rows}));
  await page.route(/\/functions(?:\/v1)?\/admin-borrower-mutate/, route => {
    const {action,payload} = route.request().postDataJSON();
    if (action === "delete" && payload.id === "b1") return route.fulfill({status:400,json:{error:"Failed"}});
    if (action === "restore") restored.push(payload.id);
    return route.fulfill({json:{data:action === "restore" ? rows[0] : []}});
  });
  await navigateApp(page,"/admin/borrowers");
  await expect(page.getByRole("row").filter({hasText:"Maya"})).toBeVisible();
  await page.getByRole("button",{name:"Select",exact:true}).click();
  await page.getByLabel("Select all borrowers").check();
  await page.getByRole("button",{name:"Archive selected"}).click();
  await page.getByRole("button",{name:"Archive",exact:true}).click();
  const toast = page.locator(".toast");
  await expect(toast).toContainText("Update incomplete");
  const undo = toast.getByRole("button",{name:"Undo"});
  const search = page.getByPlaceholder("Search borrowers");
  await search.pressSequentially("K");
  await search.press((await undo.getAttribute("aria-keyshortcuts"))!);
  await expect(search).toHaveValue("");
  await expect(undo).toBeVisible();
  await undo.click();
  await expect(page.getByRole("row").filter({hasText:"Maya"})).toBeVisible();
  expect(restored).toEqual(["b0"]);
});

test("bulk status undo preserves restricted access and each item's original status", async ({page}) => {
  const rows = ["available","lost"].map((status,i) => ({
    id:"c"+i, barcode:"CAM"+i, name:"Camera "+i, status, access_mode:"restricted",
  }));
  const writes: string[] = [];
  await page.route("**/rest/v1/items?**", route => route.fulfill({json:rows}));
  await page.route("**/rest/v1/item_access_grants?**", route => route.fulfill({json:[{profile_id:"p1",item_id:"c0"}]}));
  await page.route(/\/functions(?:\/v1)?\/admin-item-mutate/, route => {
    const {action,payload} = route.request().postDataJSON();
    if (action === "update") writes.push([payload.id,payload.status,...payload.profile_ids].join(":"));
    return route.fulfill({json:{data:action === "update" ? payload : []}});
  });
  await navigateApp(page,"/admin/items");
  await expect(page.getByRole("row").filter({hasText:"Camera 0"})).toBeVisible();
  await page.getByRole("button",{name:"Select",exact:true}).click();
  await page.getByLabel("Select all items").check();
  await page.locator(".bulk-action-bar select").selectOption("damaged");
  await page.getByRole("button",{name:"Apply status"}).click();
  await page.locator(".toast").getByRole("button",{name:"Undo"}).click();
  await expect(page.locator(".toast")).toContainText("Changes undone");
  expect(writes).toEqual(["c0:damaged:p1","c1:damaged:p1","c0:available:p1","c1:lost:p1"]);
});
