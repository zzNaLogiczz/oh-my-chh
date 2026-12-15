import { afterEach, describe, expect, it, vi } from "vitest";
import { createExcelApp, type ExcelAppHandle } from "../../src/remake/excel/app/app";
import { guardTitle } from "../../src/remake/excel/host/cover";
import { fetchExcelPage } from "../../src/remake/excel/host/fetch-page";
import { detectExcelRoute, parsePage } from "../../src/remake/excel/parse";
import { DEFAULT_EXCEL_PREFS } from "../../src/remake/excel/prefs";
import type { ExcelPage } from "../../src/remake/excel/model";
import type { HostToApp } from "../../src/remake/excel/protocol";
import { FIXTURE_BASE as base, loadExcelFixture as fixture } from "./helpers/excel-fixtures";

const home = base + "forum.php";
const follow = base + "home.php?mod=follow";
const missing = base + "thread-99999999-1-1.html";
const search = base + "search.php?mod=forum&srchtxt=" + encodeURIComponent("实木") + "&searchsubmit=yes";
const login = base + "member.php?mod=logging&action=login";
const notice = base + "home.php?mod=space&do=notice";
const html = (body: string) => new DOMParser().parseFromString(body, "text/html");

let app: ExcelAppHandle | undefined;
afterEach(() => {
  app?.destroy();
  app = undefined;
  document.body.replaceChildren();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  const root = document.createElement("div");
  document.body.append(root);
  const post = vi.fn();
  const port = { postMessage: post } as unknown as MessagePort;
  app = createExcelApp(root, { port, workbook: null, prefs: DEFAULT_EXCEL_PREFS, openOptions: vi.fn() });
  let requestId = 0;
  const show = (page: ExcelPage, url = home) => {
    const data: HostToApp = { type: "page", page, url, append: false, canBack: requestId > 0, requestId: ++requestId };
    port.onmessage!(new MessageEvent("message", { data }));
  };
  const get = (selector: string) => root.querySelector<HTMLElement>(selector)!;
  const cell = (r: number, c = 0) => get(`.xl-forum td[data-r="${r - 1}"][data-c="${c}"]`);
  const actions = () => [...root.querySelectorAll(".mb-btn")].map((b) => b.textContent);
  return { get, cell, show, post, actions };
}

function index(guest = false, count = 0) {
  const doc = fixture("forum-index");
  const header = fixture("guide-new");
  header.querySelector("script")!.textContent = "var discuz_uid = '" + (guest ? "0" : "100000") + "';";
  doc.head.append(header.querySelector("script")!);
  if (!guest) {
    if (count) header.querySelector("#myprompt")!.append(" (" + count + ")");
    doc.body.prepend(header.querySelector("#hd")!);
  }
  return parsePage(doc, home);
}

describe("M2 route and message parsing", () => {
  it("reserves notice for notifications, not Discuz prompts, and keeps secondary profile pages generic", () => {
    const paths = {
      "forum.php?mod=guide&view=new": "guide", "forum.php?mod=guide&view=hot&page=2": "guide",
      "forum.php?mod=guide&view=digest": "guide", "home.php?mod=space&do=notice&isread=1": "notice",
      "home.php?mod=space&do=favorite&view=me": "fav", "space-uid-2.html": "space",
      "home.php?mod=space&uid=2": "space", "home.php?mod=space&uid=2&do=profile": "space",
      "home.php?mod=space&uid=2&do=friend": "generic", "misc.php?mod=ranklist": "generic",
      "forum.php?mod=post&action=newthread": "post", "forum.php?mod=post&action=edit": "post",
      "forum.php?mod=post&action=reply": "post"
    };
    for (const [path, kind] of Object.entries(paths)) expect(detectExcelRoute(new URL(path, base))).toBe(kind);
  });

  it("distinguishes redirected thread, initial follow, literal deletion and other prompts", async () => {
    const doc = fixture("gone-thread");
    vi.stubGlobal("fetch", vi.fn(async () => ({ url: follow, ok: true, text: async () => doc.documentElement.outerHTML })));
    expect(await fetchExcelPage(missing)).toMatchObject({
      url: missing, page: { kind: "message", reason: "gone", requestedUrl: missing }
    });
    expect(parsePage(doc, follow)).toMatchObject({ reason: "missing-link", message: "抱歉，广播功能尚未开启" });
    const prompt = (message: string) => parsePage(html('<div id="messagetext"><p>' + message + '</p></div>'), missing);
    expect(prompt("指定的主题不存在或已被删除或正在被审核")).toMatchObject({ reason: "gone" });
    expect(prompt("没有访问权限")).toMatchObject({ reason: "message", message: "没有访问权限" });
  });

  it("keeps the real profile title for first-page parsing while the tab title stays covered", () => {
    const doc = fixture("space-uid-2");
    const original = doc.title;
    let sourceTitle = "";
    const stop = guardTitle(doc, "工作簿1.xlsx - Excel", (value) => { sourceTitle = value; });
    try {
      expect(doc.title).toBe("工作簿1.xlsx - Excel");
      expect(sourceTitle).toBe(original);
      const url = base + "home.php?mod=space&uid=2";
      expect(parsePage(doc, url, url, sourceTitle)).toMatchObject({ kind: "space", title: expect.stringContaining("的个人资料") });
    } finally { stop(); }
  });

  it("refreshes the portal entry using forum data and preserves the entry URL", async () => {
    const fetch = vi.fn(async () => ({ ok: true, url: home, text: async () => fixture("forum-index").documentElement.outerHTML }));
    vi.stubGlobal("fetch", fetch);
    expect(await fetchExcelPage(base)).toMatchObject({ url: base, page: { kind: "forum-index" } });
    expect(fetch).toHaveBeenCalledWith(home, { credentials: "include" });
  });

  it("discards redirect scripts and reads seconds and the original keyword", () => {
    const doc = fixture("search-flood");
    doc.querySelector("#messagetext p")!.insertAdjacentHTML("beforeend", "<script>setTimeout('redirect',3000)</script>");
    expect(parsePage(doc, base + "search.php", search)).toMatchObject({
      reason: "search-flood", seconds: 10, keyword: "实木", requestedUrl: search, message: "抱歉，您在 10 秒内只能进行一次搜索"
    });
  });

  it("reads only the header reminder count and never treats a guest as logged in", () => {
    const doc = fixture("guide-digest");
    doc.querySelector("#um")!.insertAdjacentHTML("beforeend", '<span id="myprompt_check"><b>（12）</b></span><a>消息 36</a>');
    expect(parsePage(doc, home)).toMatchObject({ guest: false, unread: 12 });
    doc.querySelector("script")!.textContent = "var discuz_uid = '0';";
    expect(parsePage(doc, home)).toMatchObject({ guest: true, unread: 0 });
    expect(index()).toMatchObject({ guest: false, unread: 0 });
  });
});

describe("M2 application", () => {
  it("opens quick links with one click, focuses search, and updates the badge from each response", () => {
    const { get, cell, show, post } = setup();
    show(index(false, 7));
    expect(get(".xl-sel")).toBe(cell(2));
    expect(cell(5, 1).textContent).toContain("7 条未读");
    expect(get(".sb-remind").textContent).toBe("提醒：7 条未读");
    expect((get("#commentsBtn") as HTMLButtonElement).disabled).toBe(true);
    app!.toggleBoss();
    expect(get(".sb-remind").hidden).toBe(true);
    app!.toggleBoss();
    cell(7).click();
    expect(document.activeElement).toBe(get("#q"));
    const targets = ["forum.php?mod=guide&view=new", "forum.php?mod=guide&view=hot", "forum.php?mod=guide&view=digest",
      "home.php?mod=space&do=notice", "home.php?mod=space&do=favorite&view=me"];
    targets.forEach((url, i) => {
      cell(i + 2).click();
      expect(post).toHaveBeenLastCalledWith({ type: "navigate", url: base + url, append: false });
    });
    get(".sb-remind").click();
    expect(post).toHaveBeenLastCalledWith({ type: "navigate", url: notice, append: false });
    show(parsePage(fixture("notice-read"), notice), notice);
    expect(get(".sb-remind").hidden).toBe(true);
    expect(get(".xl-sel")).toBe(cell(2, 2));
    cell(2, 2).click();
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ type: "navigate", url: expect.stringContaining("goto=findpost") }));
  });

  it("keeps guest content visible and offers login and refresh while hiding private entry counts", () => {
    const { show, get, post, cell, actions } = setup();
    show(index(true));
    expect(get(".mb-warn").textContent).toContain("登录已过期");
    expect(actions()).toEqual(["在浏览器中登录", "刷新"]);
    expect(get(".sb-remind").hidden).toBe(true);
    expect(cell(5, 1).textContent).toBe("需要登录");
    expect(cell(6, 1).textContent).toBe("需要登录");
    expect(cell(10).textContent).toBe("自由水世界2024");
    get(".mb-btn").click();
    expect(post).toHaveBeenLastCalledWith({ type: "open-original", url: login });
    get('.mb-btn[title="刷新"]').click();
    expect(post).toHaveBeenLastCalledWith({ type: "navigate", url: home, append: false, refresh: true });
    show(index());
    expect(get(".mb-warn")).toBeNull();
  });

  it("offers a board return on a deleted thread but preserves the original wording on a direct landing", () => {
    const { show, get, cell, actions, post } = setup();
    const list = base + "forum-283-1.html";
    show(parsePage(fixture("thread-list"), list), list);
    show(parsePage(fixture("gone-thread"), follow, missing), missing);
    expect(cell(1).textContent).toBe("#N/A");
    expect(cell(1).style.color).toBe("rgb(168, 0, 0)");
    expect(get(".mb-error").textContent).toContain("找不到这个主题");
    expect(actions()).toEqual(["返回", "返回版块"]);
    get('[title="返回版块"]').click();
    expect(post).toHaveBeenLastCalledWith({ type: "navigate", url: list, append: false });
    show(parsePage(fixture("gone-thread"), follow), follow);
    expect(cell(1).textContent).toBe("#N/A");
    expect(cell(1).style.color).toBe("rgb(168, 0, 0)");
    expect(cell(2).textContent).toBe("链接指向的内容不存在或已被删除");
    expect(cell(3).textContent).toBe("论坛原话：抱歉，广播功能尚未开启");
    expect(cell(3).style.color).toBe("rgb(96, 94, 92)");
    expect(actions()).toEqual(["返回", "打开版块列表"]);
    get('[title="打开版块列表"]').click();
    expect(post).toHaveBeenLastCalledWith({ type: "navigate", url: home, append: false });
  });

  it("shows the original message in A1, and opens a login wall with bypass", () => {
    const { show, cell, get, post } = setup();
    const prompt = (s: string) => parsePage(html('<div id="messagetext"><p>' + s + '</p></div>'), home);
    show(prompt("权限不足"));
    expect(cell(1).textContent).toBe("权限不足");
    expect(get(".mb-warn").textContent).toContain("权限不足");
    show(prompt("请先登录"));
    get(".mb-btn").dispatchEvent(new MouseEvent("auxclick", { button: 1 }));
    expect(post).toHaveBeenLastCalledWith({ type: "open-original", url: login, newTab: true });
  });

  it("connects protected and generic message actions and routes external links outside the iframe", () => {
    const { show, get, actions, post, cell } = setup();
    const url = base + "forum.php?mod=post&action=newthread&fid=146";
    show(parsePage(fixture("newthread"), url), url);
    expect(get(".mb-protected").textContent).toContain("这一页需要编辑器");
    expect(cell(2).textContent).toBe("版块：电脑讨论(新)");
    expect(actions()).toEqual(["在浏览器中打开", "返回"]);
    get(".mb-btn").dispatchEvent(new MouseEvent("click", { ctrlKey: true }));
    expect(post).toHaveBeenLastCalledWith({ type: "open-original", url, newTab: true });
    get(".mb-btn").click();
    expect(post).toHaveBeenLastCalledWith({ type: "open-original", url });
    const other = base + "other.php";
    show(parsePage(html('<main id="ct"><a href="https://example.org/out">外部</a><a href="forum.php">内部</a></main>'), other), other);
    expect(get(".mb-info").textContent).toContain("这一页没有专门的表格视图，已按通用格式显示");
    get(".xl-link").click();
    expect(post).toHaveBeenLastCalledWith({ type: "open-original", url: "https://example.org/out", newTab: true });
    get(".xl-link").closest("tr")!.nextElementSibling!.querySelector<HTMLElement>(".xl-link")!.click();
    expect(post).toHaveBeenLastCalledWith({ type: "navigate", url: home, append: false });
  });

  it("supports middle-click on the original-page grid action and suppresses duplicate link activations", () => {
    const { show, get, post } = setup();
    show(parsePage(fixture("gone-thread"), follow), follow);
    const original = [...document.querySelectorAll("td.xl-link")].find((el) => el.textContent?.includes("原网页"))!;
    original.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(post).toHaveBeenLastCalledWith({ type: "open-original", url: follow, newTab: true });
    show(index());
    post.mockClear();
    const link = get(".xl-sel");
    for (const [type, detail] of [["click", 1], ["click", 2], ["dblclick", 2]] as const) {
      link.dispatchEvent(new MouseEvent(type, { bubbles: true, detail }));
    }
    expect(post).toHaveBeenCalledExactlyOnceWith({ type: "navigate", url: base + "forum.php?mod=guide&view=new", append: false });
  });

  it("waits the exact ten seconds without replacing the previous page and retries once", () => {
    vi.useFakeTimers();
    const { show, get, post } = setup();
    show(index());
    const selection = get(".xl-sel");
    show(parsePage(fixture("search-flood"), search), search);
    expect(get(".xl-sel")).toBe(selection);
    expect(get(".mb-warn").textContent).toContain("将在 10 秒后自动重试“实木”");
    vi.advanceTimersByTime(9000);
    expect(get(".mb-warn").textContent).toContain("将在 1 秒");
    expect(post).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2500);
    expect(post).toHaveBeenCalledExactlyOnceWith({ type: "navigate", url: search, append: false });
  });

  it.each(["取消", "关闭", "切页", "销毁"])("does not retry after %s", (reason) => {
    vi.useFakeTimers();
    const { show, get, cell, post } = setup();
    show(index());
    show(parsePage(fixture("search-flood"), search), search);
    if (reason === "切页") cell(3).click();
    else if (reason === "销毁") { app!.destroy(); app = undefined; }
    else get('#msgbar [title="' + reason + '"]').click();
    vi.advanceTimersByTime(11000);
    expect(post).not.toHaveBeenCalledWith(expect.objectContaining({ url: search }));
    expect(get(".mb-warn")).toBeNull();
  });
});
