import { afterEach, describe, expect, it, vi } from "vitest";
import { createExcelApp, type ExcelAppHandle } from "../../src/remake/excel/app/app";
import { downloadAttachment } from "../../src/remake/excel/app/download";
import type { ExcelPage, ThreadDetailPage } from "../../src/remake/excel/model";
import { parsePage } from "../../src/remake/excel/parse";
import { DEFAULT_EXCEL_PREFS } from "../../src/remake/excel/prefs";
import type { HostToApp } from "../../src/remake/excel/protocol";
import { FIXTURE_BASE as base, loadExcelFixture as fixture } from "./helpers/excel-fixtures";

const tableUrl = base + "thread-2925931-1-1.html";
const videoUrl = base + "thread-2192109-1-1.html";
const thread = parsePage(fixture("thread-table"), tableUrl) as ThreadDetailPage;
const video = parsePage(fixture("thread-bili"), videoUrl) as ThreadDetailPage;
const firstUrl = base + "thread-2925651-1-1.html";
const nextUrl = base + "thread-2925651-2-1.html";
const second = parsePage(fixture("thread-amd-p2"), nextUrl) as ThreadDetailPage;
const first: ThreadDetailPage = {
  ...second, pageInfo: { ...second.pageInfo, page: 1, nextUrl, prevUrl: null },
  posts: Array.from({ length: 30 }, (_, i) => ({
    pid: String(i + 1), floor: i + 1, uid: String(100 + i), author: "作者" + (i + 1),
    avatar: null, postedAt: null, locked: false, blocks: [{ kind: "text", text: "第 " + (i + 1) + " 楼正文" }]
  }))
};
let app: ExcelAppHandle;
const get = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const key = (code: string, options: KeyboardEventInit = {}) =>
  window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, code, key: code, ...options }));
const cell = (r: number, c = 2) => get(`.xl-view:not([hidden]) td[data-r="${r}"][data-c="${c}"]`);
const current = () => get(".xl-card.is-current").dataset.pid;
const address = () => get<HTMLInputElement>("#nameBox").value;
function start() {
  vi.stubGlobal("localStorage", sessionStorage);
  const root = document.createElement("div");
  document.body.append(root);
  const send = vi.fn();
  const port = { postMessage: send } as unknown as MessagePort;
  app = createExcelApp(root, { port, prefs: { ...DEFAULT_EXCEL_PREFS, imagesDefault: "hide" }, workbook: null, openOptions: vi.fn() });
  let id = 0;
  const show = (page: ExcelPage, url: string, options: Partial<Extract<HostToApp, {type:"page"}>> = {}) => {
    const data: HostToApp = { type: "page", requestId: ++id, url, page, entryId: id, append: false, canBack: id > 1, ...options };
    port.onmessage!(new MessageEvent("message", { data }));
  };
  return { show, send };
}
afterEach(() => {
  app?.destroy();
  document.body.replaceChildren();
  window.localStorage.removeItem("omchhExcel:readingView");
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("M4 reading in the Excel app", () => {
  it("switches layouts at the current floor, remembers the default and restores the history entry's own mode and anchor", () => {
    const { show, send } = start();
    show(first, firstUrl);
    expect(address()).toBe("C4");
    cell(7).click();
    expect(current()).toBe("5");
    get('.sb-views [data-act="viewLayout"]').click();
    expect(get(".pl-page")).toBeTruthy();
    expect(address()).toBe("#5");
    expect(current()).toBe("5");
    expect(get(".xl-grid").hidden).toBe(true);
    get(".pl").scrollTop = 319;
    show(video, videoUrl);
    expect(get(".pl-page")).toBeTruthy();
    get('[data-tab="view"]').click();
    get('#ribbon [data-act="viewNormal"]').click();
    expect(get(".xl-comments")).toBeTruthy();
    key("ArrowLeft", { altKey: true });
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ entryId: 1, history: true }));
    show(first, firstUrl, { entryId: 1, cached: true });
    expect(get(".pl").scrollTop).toBe(319);
    expect(current()).toBe("5");
    expect(address()).toBe("#5");
    get('.sb-views [data-act="viewNormal"]').click();
    expect(address()).toBe("C8");
    expect(get(".xl-sel")).toBe(cell(7));
    expect(current()).toBe("5");
  });

  it.each([false, true])("uses one continuation for two scroll surfaces and restores appended floors in layout=%s", (layout) => {
    const { show, send } = start();
    show(first, firstUrl);
    if (layout) get('.sb-views [data-act="viewLayout"]').click();
    const pane = get(layout ? ".pl" : ".xl-comments-list");
    const grid = get(".xl-grid");
    Object.defineProperties(pane, { scrollHeight: { value: 3000 }, clientHeight: { value: 600 } });
    pane.scrollTop = 1550;
    pane.dispatchEvent(new Event("scroll"));
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: "prefetch", kind: "next", url: nextUrl });
    pane.scrollTop = 2200;
    pane.dispatchEvent(new Event("scroll"));
    grid.dispatchEvent(new Event("scroll"));
    pane.dispatchEvent(new Event("scroll"));
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith({ type: "navigate", url: nextUrl, append: true });
    show(second, nextUrl, { append: true, entryId: 1 });
    expect(all(".xl-card")).toHaveLength(34);
    expect(get<HTMLInputElement>("#pgInput").value).toBe("1–2");
    if (!layout) expect(get(".cp-meta").textContent).toBe("34 楼　第 1–2 / 2 页");
    else expect(all(".pl-page")).toHaveLength(2);
    expect(cell(33).textContent).toBe("第 2 页");
    const pid = second.posts[2].pid;
    get('[data-pid="' + pid + '"]').click();
    expect(current()).toBe(pid);
    expect(address()).toBe(layout ? "#33" : "C37");
    show(thread, tableUrl);
    key("ArrowLeft", { altKey: true });
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ restoreUrls: [nextUrl] }));
    show(first, firstUrl, { entryId: 1, cached: true, restored: [second] });
    expect(current()).toBe(pid);
    get('[data-pid="' + pid + '"] .xl-card-more').click();
    const original = all(".xl-card-menu button").find((b) => b.textContent === "在浏览器中打开")!;
    original.dispatchEvent(new MouseEvent("auxclick", { button: 1 }));
    expect(send).toHaveBeenLastCalledWith({ type: "open-original", url: nextUrl + "#pid" + pid, newTab: true });
    expect(all(".xl-card")).toHaveLength(34);
    expect(address()).toBe(layout ? "#33" : "C37");
  });

  it("updates the grid from scrolling without moving focus and keeps the pane toggle in sync", () => {
    const { show } = start();
    show(first, firstUrl);
    const pane = get(".xl-comments-list");
    Object.defineProperties(pane, { scrollHeight: { value: 9000 }, clientHeight: { value: 600 } });
    all(".xl-card").forEach((card, i) => Object.defineProperties(card, {
      offsetTop: { value: 300 * i }, offsetHeight: { value: 300 }
    }));
    const button = get(".xl-card-more");
    button.focus();
    pane.scrollTop = 805;
    pane.dispatchEvent(new Event("scroll"));
    expect(address()).toBe("C6");
    expect(current()).toBe("3");
    expect(pane.scrollTop).toBe(805);
    expect(document.activeElement).toBe(button);
    get('[title^="关闭批注窗格"]').click();
    expect(get(".xl-app").classList.contains("no-pane")).toBe(true);
    cell(9).click();
    get('[data-tab="review"]').click();
    get('[data-act="togglePane"]').click();
    expect(current()).toBe("7");
    expect(pane.scrollTop).toBe(1792);
    expect(get(".xl-app").classList.contains("no-pane")).toBe(false);
    // 关掉后，右上角「批注」同样能把窗格找回来，而不是跳去提醒。
    get('[title^="关闭批注窗格"]').click();
    expect(get("#commentsBtn").getAttribute("aria-pressed")).toBe("false");
    get("#commentsBtn").click();
    expect(get(".xl-app").classList.contains("no-pane")).toBe(false);
    expect(get("#commentsBtn").getAttribute("aria-pressed")).toBe("true");
  });

  it("filters by the actual selected author and the thread owner then clears authorid", () => {
    const { show, send } = start();
    show(first, firstUrl);
    cell(6).click();
    get('[data-tab="review"]').click();
    get('[data-act="onlyThisAuthor"]').click();
    const target = base + "forum.php?mod=viewthread&tid=2925651&page=1&authorid=103";
    expect(send).toHaveBeenLastCalledWith({ type: "navigate", url: target, append: false });
    show(first, target);
    get(".cp-hb").click();
    const op = target.replace("103", first.opUid!);
    expect(send).toHaveBeenLastCalledWith({ type: "navigate", url: op, append: false });
    show(first, op);
    expect(get(".cp-hb").getAttribute("aria-pressed")).toBe("true");
    get(".cp-hb").click();
    expect(send).toHaveBeenLastCalledWith({ type: "navigate", url: target.split("&authorid=")[0], append: false });
  });

  it("finds a comment locally and navigates between a floor and a grid address", () => {
    const { show, send } = start();
    show(video, videoUrl);
    key("KeyF", { ctrlKey: true });
    const input = get<HTMLInputElement>(".xl-dialog input");
    input.value = "大佬抓紧";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(get(".xl-find-results").textContent).toContain("#2 点评");
    expect(current()).toBe(video.posts[1].pid);
    expect(document.activeElement).toBe(input);
    key("Escape");
    for (const [ref, expected] of [["#8", "C11"], ["D5", "D5"]]) {
      key("KeyG", { ctrlKey: true });
      const field = get<HTMLInputElement>(".xl-dialog input");
      field.value = ref;
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      expect(address()).toBe(expected);
      expect(get(".xl-dialog")).toBeNull();
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("opens real thread tables as independent searchable sheets and disposes them on close", () => {
    const { show, send } = start();
    show(thread, tableUrl);
    const button = get(".rd-table .ta button");
    button.click();
    expect(get(".xl-sheet-tab.is-active").textContent).toBe("表格1");
    expect(cell(13, 1).textContent).toBe("换鞋凳");
    expect(address()).toBe("A1");
    key("KeyF", { ctrlKey: true });
    const field = get<HTMLInputElement>(".xl-dialog input");
    field.value = "换鞋凳";
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(address()).toBe("B14");
    key("Escape");
    get(".xl-sheet-tab").click();
    button.click();
    expect(get(".xl-sheet-tab.is-active").textContent).toBe("表格2");
    get('[title="关闭工作表 表格2"]').click();
    expect(get(".xl-sheet-tab.is-active").textContent).toBe("Sheet1");
    expect(all(".xl-table-sheet")).toHaveLength(1);
    get('[title="关闭工作表 表格1"]').click();
    expect(all(".xl-table-sheet, .xl-sheet-close")).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("opens Bilibili as an external URL without embedding a player", () => {
    const { show, send } = start();
    show(video, videoUrl);
    get(".rd-video button").click();
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: "open-original", newTab: true, url: "https://www.bilibili.com/video/BV1V7411P7AR/" });
    expect(get("iframe, video, embed")).toBeNull();
  });

  it("requests optional downloads only for an explicit trusted attachment click", async () => {
    const request = vi.fn().mockResolvedValue(true);
    const download = vi.fn().mockResolvedValue(1);
    vi.stubGlobal("chrome", { permissions: { request }, downloads: { download } });
    const { show } = start();
    const url = base + "thread-2863299-1-1.html";
    show(parsePage(fixture("thread-attach"), url), url);
    expect(await downloadAttachment("https://other.example/forum/item")).toBe(false);
    expect(request).not.toHaveBeenCalled();
    get(".rd-att button").click();
    await vi.waitFor(() => expect(download).toHaveBeenCalledExactlyOnceWith({
      url: expect.stringContaining("https://static.chiphell.com/forum/"), saveAs: true
    }));
    expect(request).toHaveBeenCalledWith({ permissions: ["downloads"] });
    request.mockResolvedValue(false);
    expect(await downloadAttachment(base + "forum.php?mod=attachment&aid=1")).toBe(false);
    expect(download).toHaveBeenCalledOnce();
  });
});
