import { afterEach, describe, expect, it, vi } from "vitest";
import { createHostController, startExcelHost } from "../../src/remake/excel/host/controller";
import { PageCache, type Loaded } from "../../src/remake/excel/host/page-cache";
import { APP_CONNECT, type AppToHost, type HostToApp, type NavigateRequest } from "../../src/remake/excel/protocol";

const base = "https://www.chiphell.com/";
const list = (n = 1) => base + "forum-146-" + n + ".html";
const thread = base + "thread-42-1-1.html";
const pageInfo = { page: 1, totalPages: 4, nextUrl: null, prevUrl: null, pageUrlTemplate: null };
const response = (url: string, forumName = "版块"): Loaded => ({
  page: { kind: "thread-list", fid: "146", forumName, pageInfo, parent: null, threads: [] }, url
});
const detail: Loaded = {
  url: thread, page: { kind: "thread-detail", tid: "42", title: "主题", pageInfo, parent: null, forumName: "版块",
    posts: [], views: 100, replies: 7, reply: null }
};
const flood: Loaded = {
  url: list(), page: { kind: "message", reason: "search-flood", seconds: 10, keyword: "示例", message: "稍后重试", requestedUrl: list() }
};

function pending() {
  let release!: (value: Loaded) => void;
  const promise = new Promise<Loaded>((resolve) => { release = resolve; });
  return { promise, release };
}

const flush = () => new Promise<void>((done) => setTimeout(done, 0));

function host() {
  const sent: HostToApp[] = [];
  const port = { postMessage: (msg: HostToApp) => sent.push(msg) } as unknown as MessagePort;
  const fetchPage = vi.fn(async (url: string) => response(url));
  const pushState = vi.fn();
  const controller = createHostController({
    port, fetchPage, pushState, initialPage: async () => response(list()), currentUrl: () => list(),
    goBack: vi.fn(), canGoBack: () => false, openOriginal: vi.fn(),
    submitReply: async () => ({ ok: true, message: "成功", pid: "9" })
  });
  const dispatch = (data: AppToHost) => port.onmessage!(new MessageEvent("message", { data }));
  const navigate = (url: string, extra: Partial<NavigateRequest> = {}) => dispatch({ type: "navigate", url, append: false, ...extra });
  const pages = () => sent.filter((msg) => msg.type === "page");
  return { dispatch, navigate, fetchPage, pages, sent, pushState, controller };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("reads initial Excel content from the downloaded, script-blocked document without a second request", async () => {
  const outer = document.createElement("iframe");
  document.body.append(outer);
  const doc = outer.contentDocument!;
  doc.body.innerHTML = '<div id="messagetext"><p>原页面内容<script>window.location.href="search.php"</script></p></div>';
  const win = {
    document: doc, location: { href: list() }, history: { state: null, replaceState: vi.fn() }, addEventListener: vi.fn()
  } as unknown as Window;
  vi.stubGlobal("chrome", { runtime: { getURL: (path: string) => "chrome-extension://test/" + path } });
  const fetchPage = vi.fn();
  vi.stubGlobal("fetch", fetchPage);
  const starting = startExcelHost(win);
  expect(doc.documentElement.dataset.omchhExcel).toBe("1");
  await starting;
  const frame = doc.querySelector("iframe")!;
  const handshake = vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(() => {});
  frame.dispatchEvent(new Event("load"));
  const [message, options] = handshake.mock.calls[0];
  expect(message).toBe(APP_CONNECT);
  const port = options!.transfer![0] as MessagePort;
  const messages: HostToApp[] = [];
  port.onmessage = (event) => messages.push(event.data);
  port.postMessage({ type: "ready" });
  await vi.waitFor(() => expect(messages[1]).toMatchObject({
    type: "page", page: { kind: "message", message: "原页面内容" }
  }));
  // 原站脚本已被 CSP 拦下，DOM 与服务器返回的一致；再请求一次只会多一次往返，搜索页还可能触发限频。
  expect(fetchPage).not.toHaveBeenCalled();
  port.close();
  outer.remove();
});

describe("Excel tab-local page cache", () => {
  it("keeps 40 entries in access order, shares redirect aliases and expires at exactly five minutes", async () => {
    const time = vi.spyOn(Date, "now").mockReturnValue(0);
    const cache = new PageCache(async (url) => response(url === base ? list() : url));
    await cache.request(base);
    for (let i = 2; i <= 40; i++) await cache.request(list(i));
    time.mockReturnValue(299999);
    expect(cache.get(base)?.fresh).toBe(true);
    await cache.request(list(41));
    expect(cache.get(list(2))).toBeUndefined();
    time.mockReturnValue(300000);
    expect(cache.get(list())?.fresh).toBe(false);
    expect(new PageCache(vi.fn()).get(list())).toBeUndefined();
  });

  it("allows at most two speculative requests and does not queue abandoned hovers", async () => {
    const wait = pending();
    const fetchPage = vi.fn(() => wait.promise);
    const cache = new PageCache(fetchPage);
    cache.prefetch(thread, "thread");
    cache.prefetch(thread, "thread");
    cache.prefetch(list(2), "next");
    cache.prefetch(list(3), "next");
    await flush();
    expect(fetchPage.mock.calls).toEqual([[thread], [list(2)]]);
    wait.release(detail);
    await flush();
    cache.prefetch(thread, "thread");
    expect(fetchPage).toHaveBeenCalledTimes(2);
    cache.prefetch(list(3), "next");
    await flush();
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it("only allows thread continuations as next, never on hover, and rejects sensitive pages and new searches", async () => {
    const fetchPage = vi.fn(async (url: string) => response(url));
    const cache = new PageCache(fetchPage);
    for (const href of ["https://example.org/thread-23-1-1.html", thread + "?formhash=private", list(), thread,
      base + "thread-42-2-1.html?formhash=private", base + "forum.php?mod=viewthread&tid=42&page=2&action=reply",
      base + "home.php?mod=space&do=notice&page=2", base + "home.php?mod=space&do=favorite&page=2",
      base + "forum.php?mod=post&action=reply&tid=42", base + "search.php?mod=forum&srchtxt=test&page=2"]) {
      cache.prefetch(href, "next");
      if (href !== thread) cache.prefetch(href, "thread");
    }
    await flush();
    expect(fetchPage).not.toHaveBeenCalled();
    for (const href of ["forum.php?mod=guide&view=hot&page=2", "search.php?mod=forum&searchid=11&page=2",
      "forum.php?mod=viewthread&tid=1&highlight=test", "forum.php?mod=forumdisplay&fid=146&page=2"]) {
      cache.prefetch(base + href, href.includes("viewthread") ? "thread" : "next");
      await flush();
    }
    expect(fetchPage).toHaveBeenCalledTimes(4);
    for (const href of [base + "thread-42-2-1.html", base + "forum.php?mod=viewthread&tid=42&page=2"]) {
      fetchPage.mockClear();
      cache.prefetch(href, "thread");
      await flush();
      expect(fetchPage).not.toHaveBeenCalled();
      cache.prefetch(href, "next");
      await flush();
      expect(fetchPage).toHaveBeenCalledExactlyOnceWith(href);
    }
  });

  it("never stores a failed request or a prompt, and a failed prefetch never sends a UI message", async () => {
    const t = host();
    t.fetchPage.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(flood);
    t.dispatch({ type: "prefetch", kind: "next", url: list(2) });
    await flush();
    expect(t.sent).toEqual([]);
    t.navigate(list(2));
    await flush();
    t.navigate(list(2));
    await flush();
    expect(t.fetchPage).toHaveBeenCalledTimes(3);
    expect(t.pages().map((msg) => msg.page.kind)).toEqual(["message", "thread-list"]);
  });

  it("joins an in-flight hover from two sheets, caches its result, and invalidates on a successful reply", async () => {
    const t = host();
    const wait = pending();
    t.fetchPage.mockReturnValueOnce(wait.promise).mockResolvedValue(detail);
    t.dispatch({ type: "prefetch", kind: "thread", url: thread });
    t.navigate(thread);
    t.navigate(thread, { sheetId: 1 });
    await flush();
    expect(t.fetchPage).toHaveBeenCalledExactlyOnceWith(thread);
    wait.release(detail);
    await flush();
    expect(t.pages().map((msg) => msg.sheetId)).toEqual([0, 1]);
    t.navigate(thread);
    expect(t.pages().at(-1)?.cached).toBe(true);
    t.dispatch({ type: "reply", replyId: 1, request: { tid: "42", fid: "146", formhash: "fake", message: "测试", floor: null } });
    await flush();
    t.navigate(thread);
    await flush();
    expect(t.fetchPage).toHaveBeenCalledTimes(2);
  });

  it("restores the initial page immediately, then silently refreshes stale content under the same request id", async () => {
    const time = vi.spyOn(Date, "now").mockReturnValue(0);
    const t = host();
    t.dispatch({ type: "ready" });
    await flush();
    const id = t.pages()[0].entryId!;
    t.navigate(list(), { history: true, entryId: id });
    expect(t.pages().at(-1)).toMatchObject({ cached: true, entryId: id });
    expect(t.fetchPage).not.toHaveBeenCalled();
    time.mockReturnValue(300001);
    t.fetchPage.mockResolvedValueOnce(response(list(), "更新"));
    t.controller.onPopState(0, id);
    const seen = t.pages().at(-1)!;
    expect(seen).toMatchObject({ cached: true, pop: true, entryId: id, page: { forumName: "版块" } });
    await flush();
    expect(t.pages().at(-1)).toMatchObject({ requestId: seen.requestId, entryId: id, background: true, page: { forumName: "更新" } });
    expect(t.pushState).toHaveBeenCalledTimes(1);
    t.navigate(list(), { refresh: true });
    await flush();
    expect(t.fetchPage).toHaveBeenCalledTimes(2);
    expect(t.pages().at(-1)?.cached).toBeUndefined();
  });

  it("ignores a silent failure and suppresses stale background results after navigating away", async () => {
    const time = vi.spyOn(Date, "now").mockReturnValue(0);
    const t = host();
    t.dispatch({ type: "ready" });
    await flush();
    time.mockReturnValue(300001);
    t.fetchPage.mockRejectedValueOnce(new Error("offline"));
    t.navigate(list(), { history: true });
    await flush();
    expect(t.sent.map((msg) => msg.type)).toEqual(["loading", "page", "loading", "page"]);
    const wait = pending();
    t.fetchPage.mockReturnValueOnce(wait.promise);
    t.navigate(list(), { history: true });
    t.navigate(list(2));
    await flush();
    wait.release(response(list(), "延迟返回"));
    await flush();
    expect(t.pages().at(-1)?.url).toBe(list(2));
    expect(t.pages().some((msg) => msg.background)).toBe(false);
  });

  it("restores only the contiguous cached suffix for each browser entry without requesting missing pages", async () => {
    const t = host();
    t.dispatch({ type: "ready" });
    await flush();
    const firstId = t.pages()[0].entryId!;
    t.navigate(list(2), { append: true });
    await flush();
    t.navigate(list(4), { sheetId: 1 });
    await flush();
    t.navigate(list(), { history: true, restoreUrls: [list(2), list(3), list(4)] });
    expect(t.pages().at(-1)?.restored).toEqual([response(list(2)).page]);
    expect(t.pages().at(-1)?.entryId).not.toBe(firstId);
    t.controller.onPopState(0, firstId);
    expect(t.pages().at(-1)).toMatchObject({ entryId: firstId, cached: true, restored: [response(list(2)).page] });
    expect(t.fetchPage.mock.calls).toEqual([[list(2)], [list(4)]]);
  });
});
