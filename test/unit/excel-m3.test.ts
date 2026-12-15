import { afterEach, describe, expect, it, vi } from "vitest";
import { createExcelApp, type ExcelAppHandle } from "../../src/remake/excel/app/app";
import { parsePage } from "../../src/remake/excel/parse";
import { DEFAULT_EXCEL_PREFS } from "../../src/remake/excel/prefs";
import type { ExcelPage, ThreadListPage, ThreadDetailPage } from "../../src/remake/excel/model";
import type { HostToApp } from "../../src/remake/excel/protocol";
import { FIXTURE_BASE as base, loadExcelFixture as fixture } from "./helpers/excel-fixtures";

const url = base + "forum-146-1.html";
const board = parsePage(fixture("thread-list-146"), url) as ThreadListPage;
const first = board.threads[10];
const nextUrl = board.pageInfo.nextUrl!;
const next: ThreadListPage = {
  ...board, pageInfo: { ...board.pageInfo, page: 2, nextUrl: base + "forum-146-3.html" },
  threads: [board.threads[0], ...["网络", "外设", "存储"].map((category, i) => ({
    ...first, category, title: "第二页主题" + i, tid: String(i + 1), views: 900000 + i, url: base + "thread-" + (i + 1) + "-1-1.html"
  }))]
};
const detail: ThreadDetailPage = {
  ...parsePage(fixture("thread-detail"), first.url) as ThreadDetailPage, tid: first.tid, replies: 7
};

let app: ExcelAppHandle;
const get = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const cell = (r: number, c: number) => get(`.xl-view:not([hidden]) td[data-r="${r}"][data-c="${c}"]`);
const clickMenu = (name: string) => [...document.querySelectorAll<HTMLElement>(".xl-menu .mi")].find((b) => b.textContent?.startsWith(name))!.click();
const mouse = (target: HTMLElement, type: string, opts: MouseEventInit = {}) =>
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, ...opts }));
const press = (key: string, opts: KeyboardEventInit = {}) =>
  window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...opts }));

function setup() {
  const root = document.createElement("div");
  document.body.append(root);
  const post = vi.fn();
  const port = { postMessage: post } as unknown as MessagePort;
  app = createExcelApp(root, { port, prefs: DEFAULT_EXCEL_PREFS, workbook: null, openOptions: vi.fn() });
  let n = 0;
  function show(page: ExcelPage, href: string, options: Partial<Extract<HostToApp, { type: "page" }>> = {}) {
    const data: HostToApp = { type: "page", requestId: ++n, url: href, page, append: false, canBack: n > 1, entryId: n, ...options };
    port.onmessage!(new MessageEvent("message", { data }));
  }
  show(board, url);
  return { show, post };
}

afterEach(() => {
  app.destroy();
  document.body.replaceChildren();
  sessionStorage.clear();
  vi.useRealTimers();
});

describe("M3 list integration", () => {
  it("starts on B13, remembers outline changes per board and keeps the data bars blue", () => {
    const { show } = setup();
    expect(get<HTMLInputElement>("#nameBox").value).toBe("B13");
    expect(cell(12, 1).textContent).toBe(first.title);
    expect(cell(12, 5).style.backgroundImage).toMatch(/#9dc3e6|157, 195, 230/);
    expect(cell(1, 1).closest("tr")!.hidden).toBe(true);
    get(".xl-group-toggle").click();
    expect(cell(1, 1).closest("tr")!.hidden).toBe(false);
    show({ ...board, fid: "12" }, base + "forum-12-1.html");
    expect(cell(1, 1).closest("tr")!.hidden).toBe(true);
    show(board, url);
    expect(cell(1, 1).closest("tr")!.hidden).toBe(false);
  });

  it("filters 13 of 54, sorts all matching pages and clears via the ribbon", () => {
    const { show, post } = setup();
    get(".xl-filter").click();
    get<HTMLInputElement>(".af-list input").click();
    for (const item of ["网络", "外设"]) get<HTMLInputElement>(`label[data-v="${item}"] input`).click();
    get(".af-btns .xl-btn-primary").click();
    expect(get("#sbMid").textContent).toContain("在 54 条记录中找到 13 个");
    expect(cell(0, 0).querySelector(".xl-filter.is-active")).toBeTruthy();
    mouse(cell(1, 5), "contextmenu");
    clickMenu("降序排序");
    show(next, nextUrl, { append: true });
    expect(get("#sbMid").textContent).toContain("在 57 条记录中找到 15 个");
    expect(get<HTMLInputElement>("#pgInput").value).toBe("1–2");
    expect(cell(1, 1).textContent).toBe("第二页主题1");
    expect(cell(2, 1).textContent).toBe("第二页主题0");
    get('[data-tab="data"]').click();
    get('[data-act="clearFilter"]').click();
    expect(get("#sbMid").textContent).not.toContain("找到");
    expect(cell(56, 0).textContent).toBe("第 2 页");
    expect(cell(59, 1).textContent).toBe("第二页主题2");
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps local filtering separate from server views and sends correct post and page targets", () => {
    const { post } = setup();
    mouse(cell(12, 0), "contextmenu");
    clickMenu("按所选单元格的值筛选");
    expect(get("#sbMid").textContent).toContain("在 54 条记录中找到 2 个");
    mouse(cell(1, 1), "contextmenu");
    clickMenu("发表新主题");
    expect(post).toHaveBeenLastCalledWith({ type: "navigate", url: base + "forum.php?mod=post&action=newthread&fid=146", append: false });
    get("#filterCombo").click();
    clickMenu("热门");
    expect(post).toHaveBeenLastCalledWith({ type: "navigate", url: base + "forum.php?mod=forumdisplay&fid=146&filter=heat&orderby=heats", append: false });
  });

  it("opens rows by middle click, context action and Ctrl-click without losing the original view", () => {
    const { post, show } = setup();
    mouse(cell(12, 1), "auxclick", { button: 1 });
    expect(post).toHaveBeenLastCalledWith({ type: "open-original", url: first.url, newTab: true });
    mouse(cell(12, 1), "contextmenu");
    clickMenu("在浏览器新标签页中打开");
    expect(post).toHaveBeenLastCalledWith({ type: "open-original", url: first.url, newTab: true });
    mouse(cell(12, 1), "click", { ctrlKey: true });
    expect(post).toHaveBeenLastCalledWith({ type: "navigate", sheetId: 1, url: first.url, append: false });
    show(detail, first.url, { sheetId: 1 });
    expect(get(".xl-sheet-tab.is-active").textContent).toBe("Sheet2");
    press("PageUp", { ctrlKey: true });
    expect(get<HTMLInputElement>("#nameBox").value).toBe("B13");
    expect(cell(12, 1).classList.contains("xl-new-mark")).toBe(true);
    expect(cell(12, 1).title).toContain("3 条新回复");
    expect(get<HTMLButtonElement>('[data-nav="back"]').disabled).toBe(true);
  });

  it("restores appended pages, scroll and selection by stable key on history and late refresh", () => {
    const { post, show } = setup();
    show(next, nextUrl, { append: true });
    cell(57, 1).click();
    get(".xl-grid").scrollTop = 581;
    get(".xl-grid").scrollLeft = 69;
    show(detail, first.url, { entryId: 2 });
    cell(3, 2).click();
    get(".xl-comments-list").scrollTop = 324;
    press("ArrowLeft", { altKey: true });
    expect(post).toHaveBeenLastCalledWith({ type: "navigate", url, append: false, entryId: 1, history: true, restoreUrls: [nextUrl] });
    show(board, url, { entryId: 1, cached: true, restored: [next] });
    expect(get(".xl-sel").textContent).toBe("第二页主题0");
    expect(get(".xl-grid").scrollTop).toBe(581);
    expect(get(".xl-grid").scrollLeft).toBe(69);
    cell(12, 1).click();
    get(".xl-grid").scrollTop = 101;
    const changed = { ...board, threads: [ ...board.threads.slice(0, 10), board.threads[11], first, ...board.threads.slice(12) ] };
    show(changed, url, { entryId: 1, background: true, restored: [next] });
    expect(get(".xl-sel")).toBe(cell(13, 1));
    expect(get(".xl-grid").scrollTop).toBe(101);
    expect(get(".xl-sel").style.color).toBe("rgb(127, 127, 127)");
    press("ArrowRight", { altKey: true });
    expect(post).toHaveBeenLastCalledWith({ type: "navigate", url: first.url, append: false, history: true, entryId: 2 });
    show(detail, first.url, { entryId: 2, cached: true });
    expect(get(".xl-sel")).toBe(cell(3, 2));
    expect(get(".xl-comments-list").scrollTop).toBe(324);
  });

  it("prefetches a hovered topic and the next list or thread page near 70%", () => {
    vi.useFakeTimers();
    const { post, show } = setup();
    mouse(cell(0, 1), "mousemove");
    vi.advanceTimersByTime(400);
    expect(post).not.toHaveBeenCalled();
    mouse(cell(12, 1), "mousemove");
    vi.advanceTimersByTime(349);
    expect(post).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(post).toHaveBeenCalledExactlyOnceWith({ type: "prefetch", url: first.url, kind: "thread" });
    const scroll = () => {
      const grid = get(".xl-grid");
      Object.defineProperties(grid, { clientHeight: { value: 500 }, scrollHeight: { value: 2240 } });
      grid.scrollTop = 910;
      grid.dispatchEvent(new Event("scroll"));
    };
    scroll();
    expect(post).toHaveBeenLastCalledWith({ type: "prefetch", url: nextUrl, kind: "next" });
    post.mockClear();
    show(detail, first.url);
    scroll();
    expect(post).toHaveBeenCalledExactlyOnceWith({ type: "prefetch", url: detail.pageInfo.nextUrl, kind: "next" });
  });

  it("focuses an empty search and handles an actual title search", () => {
    const { show, post } = setup();
    const href = base + "search.php?mod=forum";
    show(parsePage(new DOMParser().parseFromString("<div></div>", "text/html"), href), href);
    expect(cell(1, 0).textContent).toBe("在标题栏的搜索框输入关键词（Alt+Q）");
    expect(document.activeElement).toBe(get("#q"));
    const input = get<HTMLInputElement>("#q");
    input.value = "实木";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(post).toHaveBeenLastCalledWith({ type: "navigate", url: href + "&srchtxt=" + encodeURIComponent("实木") + "&searchsubmit=yes", append: false });
  });
});
