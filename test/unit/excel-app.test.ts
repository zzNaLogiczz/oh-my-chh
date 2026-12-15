import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createExcelApp, type ExcelAppHandle } from "../../src/remake/excel/app/app";
import { parsePage } from "../../src/remake/excel/parse";
import type { AppToHost, HostToApp } from "../../src/remake/excel/protocol";
import { DEFAULT_EXCEL_PREFS } from "../../src/remake/excel/prefs";
import type { WbSheet, WorkbookModel } from "../../src/remake/excel/workbook/model";
import { loadExcelFixture } from "./helpers/excel-fixtures";

const sheet = (name: string): WbSheet => ({
  name, rowCount: 2, colCount: 2, colWidths: [80, 80], rowHeights: [20, 20],
  cells: [{ r: 0, c: 0, text: `${name}-A1` }], merges: [], frozenRows: 0, frozenCols: 0, truncated: false
});
const workbook = (...names: string[]): WorkbookModel => ({
  version: 1, fileName: "Q4.xlsx", importedAt: "2026-10-21T00:00:00.000Z", styles: [], activeSheet: 0, sheets: names.map(sheet)
});

let channel: MessageChannel;
let received: AppToHost[];
let app: ExcelAppHandle;
let root: HTMLElement;

function start(wb: WorkbookModel | null = workbook("对账明细", "汇总"), original = false) {
  root = document.createElement("div");
  document.body.append(root);
  app = createExcelApp(root, { port: channel.port2, original, prefs: { ...DEFAULT_EXCEL_PREFS, displayName: "Q4.xlsx" }, workbook: wb, openOptions: vi.fn() });
}
const send = (message: HostToApp) => channel.port1.postMessage(message);
const tabs = () => [...root.querySelectorAll(".xl-sheet-tab")].map((t) => t.textContent);
const activeTab = () => root.querySelector(".xl-sheet-tab.is-active")?.textContent;
const press = (init: KeyboardEventInit) => window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
const forumIndex = parsePage(loadExcelFixture("forum-index"), "https://www.chiphell.com/forum.php");

beforeEach(() => {
  sessionStorage.clear();
  document.body.innerHTML = "";
  channel = new MessageChannel();
  received = [];
  channel.port1.onmessage = (event) => received.push(event.data as AppToHost);
});
afterEach(() => {
  app?.destroy();
  vi.unstubAllGlobals();
  channel.port1.close();
  channel.port2.close();
});

describe("excel app", () => {
  it("shows imported sheets plus one neutral forum sheet and starts on the workbook", () => {
    start();
    expect(tabs()).toEqual(["对账明细", "汇总", "Sheet1"]);
    expect(app.mode).toBe("workbook");
    expect(activeTab()).toBe("对账明细");
    expect(root.querySelector(".xl-title")?.textContent).toBe("Q4.xlsx");
  });

  it("picks the next free SheetN name", () => {
    start(workbook("Sheet1", "Sheet2"));
    expect(tabs()).toEqual(["Sheet1", "Sheet2", "Sheet3"]);
  });

  it("opens only the forum without an import and creates a blank Sheet2 on demand", () => {
    start(null);
    expect(tabs()).toEqual(["Sheet1"]);
    expect(app.mode).toBe("forum");
    expect(root.querySelector("#sbMid button")?.textContent).toBe("导入自己的工作簿，老板键会切到它");
    root.querySelector<HTMLButtonElement>("#sbMid button")!.click();
    expect(root.querySelector(".xl-backstage h1")?.textContent).toBe("打开");
    app.toggleBoss();
    expect(root.querySelector(".xl-backstage")).toBeNull();
    expect(tabs()).toEqual(["Sheet1", "Sheet2"]);
    expect(activeTab()).toBe("Sheet2");
    expect(root.querySelector("#sbMid")?.textContent).toBe("");
    expect(root.querySelector(".xl-workbook .xl-sel")?.textContent).toBe("");
  });

  it("toggles between forum and the last workbook sheet with the boss key", async () => {
    start();
    send({ type: "page", requestId: 1, url: "https://www.chiphell.com/forum.php", page: forumIndex, append: false, canBack: false });
    await vi.waitFor(() => expect(root.textContent).toContain("自由水世界2024"));
    press({ code: "Digit1", altKey: true });
    expect(app.mode).toBe("forum");
    expect(activeTab()).toBe("Sheet1");
    expect(sessionStorage.getItem("omchh-excel-forum")).toBe("1");
    press({ code: "Digit1", altKey: true });
    expect(app.mode).toBe("workbook");
    expect(activeTab()).toBe("对账明细");
  });

  it("starts on the forum sheet when this tab already entered it", () => {
    sessionStorage.setItem("omchh-excel-forum", "1");
    start();
    expect(app.mode).toBe("forum");
  });

  it("asks the host to navigate when a forum row is activated", async () => {
    start();
    send({ type: "page", requestId: 1, url: "https://www.chiphell.com/forum.php", page: forumIndex, append: false, canBack: false });
    await vi.waitFor(() => expect(root.textContent).toContain("自由水世界2024"));
    root.querySelector(".xl-sheet-tab:last-of-type")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const cell = [...root.querySelectorAll<HTMLElement>("td[data-r]")].find((td) => td.textContent === "自由水世界2024")!;
    cell.click();
    cell.closest(".xl-grid")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() => expect(received).toContainEqual({ type: "navigate", url: "https://www.chiphell.com/forum-312-1.html", append: false }));
  });

  it("opens the comments pane with paging visible and exposes author controls on Review", async () => {
    start();
    const detail = parsePage(loadExcelFixture("thread-2904948"), "https://www.chiphell.com/thread-2904948-1-1.html");
    send({ type: "page", requestId: 2, url: "https://www.chiphell.com/thread-2904948-1-1.html", page: detail, append: false, canBack: false });
    await vi.waitFor(() => expect(root.querySelector(".xl-comments")).not.toBeNull());
    app.toggleBoss();
    expect(root.querySelector(".xl-tab.is-active")?.textContent).toBe("开始");
    expect(root.querySelector("#pgInput")).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-tab="review"]')!.click();
    expect(root.querySelector(".xl-tab.is-active")?.textContent).toBe("审阅");
    expect(root.querySelector('[data-act="onlyAuthor"]')).not.toBeNull();
  });

  it("shows the login wall in A1 and a warning on the forum only", async () => {
    start();
    send({ type: "page", requestId: 3, url: "https://www.chiphell.com/forum.php", page: { kind: "message", reason: "login-required", message: "您需要先登录才能继续本操作" }, append: false, canBack: false });
    app.toggleBoss();
    await vi.waitFor(() => expect(root.querySelector("#msgbar .mb-warn")?.textContent).toContain("您需要先登录才能继续本操作"));
    expect(root.querySelector(".xl-forum .xl-sel")?.textContent).toBe("您需要先登录才能继续本操作");
    app.toggleBoss();
    expect(root.querySelector("#msgbar")!.childElementCount).toBe(0);
    expect(root.querySelector(".xl-status")?.textContent).not.toContain("登录");
  });

  it("searches through the Find dialog", async () => {
    start();
    press({ code: "KeyF", key: "f", ctrlKey: true });
    const input = root.querySelector<HTMLInputElement>(".xl-dialog input")!;
    const scope = root.querySelector<HTMLSelectElement>(".xl-dialog select")!;
    expect(scope.value).toBe("sheet");
    scope.value = "book";
    scope.dispatchEvent(new Event("change"));
    input.value = "5090";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() => expect(received).toContainEqual({
      type: "navigate", url: "https://www.chiphell.com/search.php?mod=forum&srchtxt=5090&searchsubmit=yes", append: false
    }));
    expect(app.mode).toBe("forum");
  });

  it("asks for the next page near the end of a thread list", async () => {
    start();
    const list = parsePage(loadExcelFixture("thread-list"), "https://www.chiphell.com/forum-283-1.html");
    send({ type: "page", requestId: 4, url: "https://www.chiphell.com/forum-283-1.html", page: list, append: false, canBack: false });
    app.toggleBoss();
    await vi.waitFor(() => expect(root.querySelector("#sbMid")?.textContent).toContain("大恶魔的Blog"));
    root.querySelector(".xl-forum .xl-grid")!.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() => expect(received).toContainEqual({ type: "navigate", url: "https://www.chiphell.com/forum-283-2.html", append: true }));
  });
});

describe("M1 sheet isolation", () => {
  const home = "https://www.chiphell.com/forum.php";
  const url = "https://www.chiphell.com/thread-2904948-1-1.html";
  const detail = parsePage(loadExcelFixture("thread-2904948"), url);
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const key = (node: HTMLElement, init: KeyboardEventInit) => node.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
  const boss = { altKey: true, code: "Digit1" };
  const reference = (address: string) => {
    const input = get<HTMLInputElement>("#nameBox");
    input.focus();
    input.value = address;
    key(input, { key: "Enter" });
  };
  const formula = () => [get<HTMLInputElement>("#nameBox").value, get("#fbText").textContent];
  const visible = ".xl-view:not([hidden]) ";
  const page = (requestId: number, sheetId = 0, target = home) =>
    send({ type: "page", requestId, sheetId, url: target, page: target === url ? detail : forumIndex, append: false, canBack: requestId > 1 });

  it("restores selections, formulas, scroll and search, even when an inactive forum finishes loading", async () => {
    const data = workbook("sheet1", "汇总", "Sheet3");
    data.activeSheet = 1;
    data.sheets[1].cells.push({ r: 1, c: 1, text: "12", formula: "=6+6" });
    start(data);
    expect(activeTab()).toBe("汇总");
    expect(tabs().at(-1)).toBe("Sheet2");
    reference("b2");
    const grid = get(visible + ".xl-grid");
    grid.scrollLeft = 64;
    page(1, 0, url);
    await vi.waitFor(() => expect(get(".xl-comments")).toBeTruthy());
    expect(formula()).toEqual(["B2", "=6+6"]);
    app.toggleBoss();
    reference("#1");
    const [address, text] = formula();
    expect(address).toBe("C4");
    const summary = get(visible + ".xl-sel").textContent;
    expect(summary).toBe(text!.length > 120 ? text!.slice(0, 120) + "…" : text);
    expect(text).toBeTruthy();
    const forumGrid = get(visible + ".xl-grid");
    forumGrid.scrollTop = 350;
    get<HTMLInputElement>("#q").value = "私有查询";
    app.toggleBoss();
    expect(formula()).toEqual(["B2", "=6+6"]);
    expect(get(visible + ".xl-sel").textContent).toBe("12");
    expect(get(".sb-agg").textContent).toBe("求和 12");
    expect(grid.scrollLeft).toBe(64);
    expect(get<HTMLInputElement>("#q").value).toBe("");
    expect(get(".xl-navgroup").hidden).toBe(true);
    app.toggleBoss();
    expect(formula()).toEqual([address, text]);
    expect(get(visible + ".xl-sel").textContent).toBe(summary);
    expect(forumGrid.scrollTop).toBe(350);
    expect(get<HTMLInputElement>("#q").value).toBe("私有查询");
  });

  it("prepares the target workbook offscreen without affecting the visible sheet", async () => {
    const idle = vi.fn();
    vi.stubGlobal("requestIdleCallback", idle);
    sessionStorage.setItem("omchh-excel-forum", "1");
    start();
    page(1);
    await vi.waitFor(() => expect(formula()).toEqual(["A2", "导读　最新主题"]));
    expect(get(".xl-workbook .xl-grid")).toBeNull();
    idle.mock.calls[0][0]();
    const ready = get(".xl-workbook .xl-grid");
    expect(ready).toBeTruthy();
    expect(formula()).toEqual(["A2", "导读　最新主题"]);
    app.toggleBoss();
    expect(get(visible + ".xl-grid")).toBe(ready);
    expect(formula()).toEqual(["A1", "对账明细-A1"]);
  });

  it("cleans up menus, image tools and dialogs, and honors IME in text fields", async () => {
    start(null);
    page(1, 0, url);
    await vi.waitFor(() => expect(get(".xl-thumb")).toBeTruthy());
    get(".xl-sel").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    expect(get(".xl-menu")).toBeTruthy();
    app.toggleBoss();
    expect(get(".xl-menu")).toBeNull();
    app.toggleBoss();
    get(".xl-thumb").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(get(".is-ctx").hidden).toBe(false);
    expect(document.querySelector(".xl-lightbox")).toBeTruthy();
    app.toggleBoss();
    expect(get(".is-ctx").hidden).toBe(true);
    expect(document.querySelector(".xl-lightbox")).toBeNull();
    app.toggleBoss();
    press({ ctrlKey: true, code: "KeyF" });
    const find = get(".xl-dialog input");
    key(find, { ...boss, isComposing: true });
    expect(app.mode).toBe("forum");
    expect(get(".xl-dialog input")).toBe(find);
    key(find, boss);
    expect(get(".xl-dialog")).toBeNull();
    expect(app.mode).toBe("workbook");
    app.toggleBoss();
    get(".xl-card-more").click();
    expect(get(".xl-card-menu")).toBeTruthy();
    app.toggleBoss();
    expect(get(".xl-card-menu")).toBeNull();
  });

  it("keeps the old grid usable, isolates errors and retries the failed URL", async () => {
    start(null);
    page(1);
    await vi.waitFor(() => expect(formula()[1]).toBe("导读　最新主题"));
    const grid = get(".xl-grid");
    send({ type: "loading", requestId: 3, url });
    await vi.waitFor(() => expect(get(".xl-status-text").textContent).toContain("正在打开"));
    expect(get(".xl-app").classList.contains("is-busy")).toBe(true);
    reference("B9");
    expect(formula()).toEqual(["B9", "今日"]);
    send({ type: "error", requestId: 3, url, message: "连接中断" });
    page(2, 0, url);
    await vi.waitFor(() => expect(get("#msgbar .mb-error")?.textContent).toContain("连接中断"));
    expect(get(".xl-dialog")).toBeNull();
    expect(get(".xl-grid")).toBe(grid);
    expect(formula()).toEqual(["B9", "今日"]);
    expect(get(".xl-status-text").textContent).toBe("就绪");
    app.toggleBoss();
    expect(get("#msgbar").childElementCount).toBe(0);
    app.toggleBoss();
    expect(get(".mb-btn").textContent).toBe("重试");
    get(".mb-btn").click();
    await vi.waitFor(() => expect(received).toContainEqual({ type: "navigate", url, append: false }));
    expect(get(".mb-error")).toBeNull();
    page(4, 0, url);
    await vi.waitFor(() => expect(get(".xl-comments")).toBeTruthy());
    expect(get(".xl-app").classList.contains("is-busy")).toBe(false);
  });

  it("routes independent forum histories and does not treat a copied table as a boss workbook", async () => {
    start(null);
    page(1);
    page(2, 0, url);
    await vi.waitFor(() => expect(get(".xl-comments")).toBeTruthy());
    get(".xl-sheet-add").click();
    await vi.waitFor(() => expect(received).toContainEqual({ type: "navigate", sheetId: 1, url: home, append: false }));
    page(3, 1);
    await vi.waitFor(() => expect(formula()[1]).toBe("导读　最新主题"));
    expect(get<HTMLButtonElement>('[data-nav="back"]').disabled).toBe(true);
    reference("B9");
    press({ ctrlKey: true, key: "PageUp" });
    expect(activeTab()).toBe("Sheet1");
    press({ altKey: true, key: "ArrowLeft" });
    await vi.waitFor(() => expect(received).toContainEqual({ type: "navigate", url: home, append: false, history: true }));
    page(4);
    await vi.waitFor(() => expect(get<HTMLButtonElement>('[data-nav="forward"]')?.disabled).toBe(false));
    get('[data-nav="forward"]').click();
    await vi.waitFor(() => expect(received).toContainEqual({ type: "navigate", url, append: false, history: true }));
    press({ ctrlKey: true, key: "PageDown" });
    page(5, 0, url);
    await vi.waitFor(() => expect(get(".xl-comments")).toBeTruthy());
    expect(formula()).toEqual(["B9", "今日"]);
    app.openTable({ columns: [{ width: 100 }], rows: [{ cells: [{ text: "摘录" }] }], merges: [], frozenCols: 0, frozenRows: 0 });
    expect(activeTab()).toBe("表格1");
    expect(formula()).toEqual(["A1", "摘录"]);
    app.toggleBoss();
    expect(activeTab()).toBe("Sheet3");
    expect(formula()).toEqual(["A1", ""]);
    app.toggleBoss();
    expect(activeTab()).toBe("Sheet2");
    expect(formula()).toEqual(["B9", "今日"]);
  });

  it("forces the workbook over the original and switches permanently to normal mode on forum selection", async () => {
    sessionStorage.setItem("omchh-excel-forum", "1");
    start(null, true);
    expect(activeTab()).toBe("Sheet2");
    app.toggleBoss();
    await vi.waitFor(() => expect(received).toContainEqual({ type: "restore-original" }));
    get(".xl-sheet-tab").click();
    await vi.waitFor(() => expect(received).toContainEqual({ type: "enter-forum" }));
    app.toggleBoss();
    expect(activeTab()).toBe("Sheet2");
    app.toggleBoss();
    expect(activeTab()).toBe("Sheet1");
  });

  it("closes the filter menu on a boss switch and retries a failed append as an append", async () => {
    start(null);
    const listUrl = "https://www.chiphell.com/forum-283-1.html";
    const next = "https://www.chiphell.com/forum-283-2.html";
    const list = parsePage(loadExcelFixture("thread-list"), listUrl);
    send({ type: "loading", requestId: 1, url: listUrl });
    await vi.waitFor(() => expect(get(".is-busy .xl-grid")).toBeTruthy());
    send({ type: "page", page: list, url: listUrl, requestId: 1, append: false, canBack: false });
    await vi.waitFor(() => expect(get<HTMLInputElement>("#pgInput").value).toBe("1"));
    get("#filterCombo").click();
    expect(get(".xl-menu").textContent).toContain("全部");
    press(boss);
    expect(get(".xl-menu")).toBeNull();
    press(boss);
    get(".xl-forum .xl-grid").dispatchEvent(new Event("scroll"));
    const requests = () => received.filter((message) => message.type === "navigate");
    await vi.waitFor(() => expect(requests()).toEqual([{ type: "navigate", url: next, append: true }]));
    send({ type: "error", url: next, requestId: 2, message: "网络错误" });
    await vi.waitFor(() => expect(get(".mb-btn")).toBeTruthy());
    get(".mb-btn").click();
    await vi.waitFor(() => expect(requests()).toHaveLength(2));
    expect(requests()[1]).toEqual(requests()[0]);
  });

  it("preserves a reply draft while handling the boss key inside its textarea", async () => {
    start(null);
    const threadUrl = "https://www.chiphell.com/thread-2192109-1-1.html";
    const thread = parsePage(loadExcelFixture("thread-detail"), threadUrl);
    if (thread.kind !== "thread-detail") throw new Error("帖子夹具解析失败");
    thread.reply = { fid: "22", formhash: "test-only" };
    send({ type: "page", page: thread, url: threadUrl, requestId: 1, append: false, canBack: false });
    await vi.waitFor(() => expect(get(".xl-comments-foot textarea")).toBeTruthy());
    const field = get<HTMLTextAreaElement>(".xl-comments-foot textarea");
    field.focus();
    field.value = "未发送草稿";
    key(field, { ...boss, isComposing: true });
    expect(app.mode).toBe("forum");
    key(field, boss);
    expect(app.mode).toBe("workbook");
    expect(get("#fbText").textContent).toBe("");
    app.toggleBoss();
    expect(get<HTMLTextAreaElement>(".xl-comments-foot textarea").value).toBe("未发送草稿");
    expect(received.some((m) => m.type === "reply")).toBe(false);
  });

  it("opens a title search from a workbook and exposes the current original page through File", async () => {
    start();
    page(1);
    await vi.waitFor(() => expect(get(".xl-forum .xl-table")).toBeTruthy());
    press({ altKey: true, code: "KeyQ" });
    const input = get<HTMLInputElement>("#q");
    expect(document.activeElement).toBe(input);
    input.value = "A & B";
    key(input, { key: "Enter" });
    expect(app.mode).toBe("forum");
    await vi.waitFor(() => expect(received).toContainEqual({
      type: "navigate", url: "https://www.chiphell.com/search.php?mod=forum&srchtxt=A%20%26%20B&searchsubmit=yes", append: false
    }));
    get('[data-tab="file"]').click();
    get('[data-command="open-original"]').click();
    await vi.waitFor(() => expect(received).toContainEqual({ type: "open-original", url: home }));
    app.toggleBoss();
    expect(get<HTMLInputElement>("#q").value).toBe("");
  });

  it("keeps a deduplicated recent list through a reload in this tab", async () => {
    start(null);
    page(1);
    page(2, 0, url);
    page(3);
    await vi.waitFor(() => expect(get<HTMLButtonElement>('[data-nav="back"]')?.disabled).toBe(false));
    app.destroy();
    start(null);
    get("#sbMid button").click();
    const recent = [...root.querySelectorAll(".bs-recent button")];
    expect(recent).toHaveLength(2);
    expect(recent[0].textContent).toContain(home);
    expect(recent[1].textContent).toContain(url);
  });
});
