// 宿主控制器：响应 iframe 的导航请求（抓取 → 解析 → 回传），维护浏览器历史，丢弃过期响应
import { matchesShortcut } from "../keys";
import { detectExcelRoute, parsePage } from "../parse";
import { excelWindowTitle, loadExcelPrefs, type ExcelPrefs } from "../prefs";
import type { AppToHost, HostToApp, NavigateRequest, ReplyOutcome, ReplyRequest } from "../protocol";
import { PageCache, PAGE_LIMIT, type Loaded } from "./page-cache";
import { openOriginal } from "./bypass";
import { captureOriginal, coverPage, guardFavicon, guardTitle, removeSkeleton } from "./cover";
import { fetchExcelPage } from "./fetch-page";
import { mountAppFrame } from "./frame";
import { submitReply } from "./reply";

const NETWORK_ERROR = "无法连接到数据源，请检查网络后重试。";

export function createRequestGate() {
  let sequence = 0;
  const latest = new Map<number, number>();
  return {
    begin(sheetId = 0) { latest.set(sheetId, ++sequence); return sequence; },
    isLatest(id: number, sheetId = 0) { return latest.get(sheetId) === id; }
  };
}

export interface HostControllerDeps {
  port: MessagePort;
  fetchPage(url: string): Promise<Loaded>;
  initialPage(): Promise<Loaded>;
  submitReply(request: ReplyRequest): Promise<ReplyOutcome>;
  pushState(url: string, sheetId: number, entryId: number): void;
  replaceState?(url: string, sheetId: number, entryId?: number): void;
  restoreOriginal?(): void;
  onEnterForum?(): void;
  setTitle?(title: string): void;
  /** 只有应用内 pushState 产生过的历史才允许后退，避免一步退出 chh 到别的网站 */
  canGoBack(): boolean;
  goBack(): void;
  currentUrl(): string;
  openOriginal(url: string, newTab?: boolean): void;
  onReady?(): void;
}

export function createHostController(deps: HostControllerDeps): { onPopState(sheetId?: number, entryId?: number): void; dispose(): void } {
  const gate = createRequestGate();
  let active = 0;
  let original = !!deps.restoreOriginal;
  let disposed = false;
  const send = (message: HostToApp) => deps.port.postMessage(message);

  const cache = new PageCache(deps.fetchPage);
  const currentEntry = new Map<number, number>();
  // 浏览器历史只写 ID。追加页地址留在本标签内存，回退时不为补齐缺页发请求。
  const appended = new Map<number, string[]>();
  let sequence = Date.now();

  async function load(input: Omit<NavigateRequest, "type">, reason: "initial" | "navigate" | "pop"): Promise<void> {
    const { url, append, sheetId = 0, refresh, history, restoreUrls } = input;
    const requestId = gate.begin(sheetId);
    const latest = () => !disposed && gate.isLatest(requestId, sheetId);
    const result = { requestId, sheetId, ...(reason === "pop" ? { pop: true as const } : {}) };
    const entryId = input.entryId ?? ((append || refresh) ? currentEntry.get(sheetId) : undefined) ?? ++sequence;
    send({ type: "loading", ...result, url });

    function deliver(loaded: Loaded, source: "cached" | "background" | "network") {
      const { page } = loaded;
      const restored = [];
      if (restoreUrls && page.kind !== "message") {
        for (const href of restoreUrls.slice(0, PAGE_LIMIT - 1)) {
          const next = cache.get(href)?.loaded.page;
          if (!next || next.kind !== page.kind || !!next.guest !== !!page.guest) break;
          restored.push(next);
        }
      }
      if (source !== "background" && !(page.kind === "message" && page.reason === "search-flood")) {
        if (append) {
          const urls = appended.get(entryId);
          if (page.kind !== "message" && urls && urls.length < PAGE_LIMIT - 1) urls.push(loaded.url);
        } else {
          currentEntry.set(sheetId, entryId);
          appended.delete(entryId);
          appended.set(entryId, restoreUrls?.slice(0, restored.length) ?? []);
          if (appended.size > PAGE_LIMIT) appended.delete(appended.keys().next().value!);
          if (active === sheetId) {
            if (reason === "navigate" && !refresh) deps.pushState(loaded.url, sheetId, entryId);
            else deps.replaceState?.(loaded.url, sheetId, entryId);
          }
        }
      }
      send({ type: "page", ...result, url: loaded.url, page, append, entryId, canBack: deps.canGoBack(),
        ...(source === "cached" && { cached: true }), ...(source === "background" && { background: true }),
        ...(restoreUrls && { restored }) });
    }

    const hit = !refresh && reason !== "initial" ? cache.get(url) : undefined;
    const immediate = hit && (hit.fresh || history || reason === "pop");
    try {
      if (immediate) {
        deliver(hit.loaded, "cached");
        if (hit.fresh) return;
      }
      const loaded = await cache.request(url, reason === "initial" ? deps.initialPage : undefined);
      if (!latest()) return;
      // 静默刷新失败或内容相同时保留已经恢复的表和焦点。
      if (immediate && (loaded.page.kind === "message" || JSON.stringify(hit.loaded.page) === JSON.stringify(loaded.page))) return;
      deliver(loaded, immediate ? "background" : "network");
    } catch {
      if (latest() && !immediate) send({ type: "error", ...result, url, message: NETWORK_ERROR });
    }
  }

  deps.port.onmessage = (event: MessageEvent) => {
    const message = event.data as AppToHost;
    if (message.type === "ready") {
      deps.onReady?.();
      if (!original) void load({ url: deps.currentUrl(), append: false }, "initial");
    } else if (message.type === "restore-original") {
      if (original) deps.restoreOriginal?.();
    } else if (message.type === "enter-forum") {
      if (!original) return;
      original = false;
      deps.onEnterForum?.();
      void load({ url: deps.currentUrl(), append: false }, "initial");
    } else if (message.type === "title") {
      deps.setTitle?.(message.title);
    } else if (message.type === "activate") {
      active = message.sheetId;
      if (message.url && !original) deps.replaceState?.(message.url, active, currentEntry.get(active));
    } else if (message.type === "navigate") {
      void load(message, "navigate");
    } else if (message.type === "prefetch") {
      if (!original) cache.prefetch(message.url, message.kind);
    } else if (message.type === "back") {
      if (deps.canGoBack()) deps.goBack();
    } else if (message.type === "open-original") {
      if (message.newTab) deps.openOriginal(message.url, true);
      else deps.openOriginal(message.url);
    } else if (message.type === "reply") {
      // 回帖不走请求闸门：它和翻页互不影响，每次提交都要有回音
      void deps.submitReply(message.request)
        .catch((): ReplyOutcome => ({ ok: false, message: NETWORK_ERROR, pid: null }))
        .then((outcome) => {
          if (outcome.ok) cache.invalidateThread(message.request.tid);
          send({ type: "reply-result", replyId: message.replyId, outcome });
        });
    }
  };

  return {
    onPopState(sheetId = 0, entryId) {
      if (original) return;
      active = sheetId;
      const url = deps.currentUrl();
      void load({ url, append: false, sheetId, entryId, restoreUrls: entryId ? appended.get(entryId) : undefined }, "pop");
    },
    dispose() { disposed = true; cache.clear(); appended.clear(); deps.port.onmessage = null; }
  };
}

function domReady(doc: Document): Promise<void> {
  if (doc.readyState !== "loading") return Promise.resolve();
  return new Promise((resolve) => doc.addEventListener("DOMContentLoaded", () => resolve(), { once: true }));
}

/** 读取当前标签页已经下载的原站文档。正常接管时站点脚本被 CSP 拦下，DOM 与服务器返回的一致，不必再请求一次。 */
async function originalPage(win: Window, pageTitle: () => string): Promise<Loaded> {
  const href = win.location.href;
  if (detectExcelRoute(new URL(href)) === "portal-home") return fetchExcelPage(href);
  await domReady(win.document);
  // document_start 若先插入标题节点，解析器随后写入的站点标题可能位于第二个节点。
  const title = win.document.querySelectorAll("head title")[1]?.textContent || pageTitle() || "页面";
  return { page: parsePage(win.document, href, href, title), url: href };
}

/** 应用内历史深度存在 history.state 里：刷新后仍在，回到进入 chh 的第一页时为 0 */
function historyDepth(win: Window): number {
  const state = win.history.state as { omchhExcelDepth?: unknown } | null;
  return typeof state?.omchhExcelDepth === "number" ? state.omchhExcelDepth : 0;
}

export async function startExcelHost(win: Window): Promise<void> {
  const doc = win.document;
  // 第一步同步遮住原站，再异步读取显示文件名
  coverPage(doc);
  mountHost(win, await loadExcelPrefs());
}

/** 原网页平时仅监听老板键，按下后才挂载应用。 */
export async function bindOriginalBoss(win: Window): Promise<void> {
  const prefs = await loadExcelPrefs();
  function onBoss(event: KeyboardEvent): void {
    if (event.repeat || !matchesShortcut(event, prefs.bossKey)) return;
    event.preventDefault();
    event.stopPropagation();
    win.removeEventListener("keydown", onBoss, true);
    const restore = captureOriginal(win);
    coverPage(win.document);
    mountHost(win, prefs, () => {
      restore();
      win.addEventListener("keydown", onBoss, true);
    });
  }
  win.addEventListener("keydown", onBoss, true);
}

function mountHost(win: Window, prefs: ExcelPrefs, restore?: () => void): void {
  const doc = win.document;
  let sourceTitle = "";
  let stopTitle = guardTitle(doc, excelWindowTitle(prefs), (value) => { sourceTitle = value; });
  const stopIcon = guardFavicon(doc);
  const { frame, port } = mountAppFrame(doc, chrome.runtime.getURL("excel/app.html"), !!restore);
  frame.style.visibility = "hidden";
  let controller: ReturnType<typeof createHostController> | undefined;
  const knownSheets = new Set([0]);

  function onPopState(event: PopStateEvent): void {
    // 刷新后以前的附加工作表已经不存在，交给当前的第一张论坛表。
    const sheetId = event.state?.omchhExcelSheet;
    const id = event.state?.omchhExcelEntry;
    controller?.onPopState(knownSheets.has(sheetId) ? sheetId : 0, Number.isSafeInteger(id) ? id : undefined);
  }

  function restoreOriginal(): void {
    if (!restore) return;
    win.removeEventListener("keydown", onKeyDown, true);
    win.removeEventListener("popstate", onPopState);
    controller?.dispose();
    void port.then((p) => p.close());
    frame.remove();
    stopTitle();
    stopIcon();
    restore();
  }

  function onKeyDown(event: KeyboardEvent): void {
    const action = matchesShortcut(event, prefs.bossKey) ? "boss" : matchesShortcut(event, prefs.imagesKey) ? "images" : null;
    if (!action || event.repeat) return;
    event.preventDefault();
    event.stopPropagation();
    // iframe 尚未握手时也能立即再按一次切回原网页。
    if (restore && action === "boss") { restoreOriginal(); return; }
    void port.then((p) => { p.postMessage({ type: "hotkey", action } satisfies HostToApp); frame.focus(); });
  }

  win.addEventListener("keydown", onKeyDown, true);
  void port.then((p) => {
    if (!frame.isConnected) return;
    controller = createHostController({
      port: p,
      fetchPage: fetchExcelPage,
      initialPage: () => originalPage(win, () => sourceTitle),
      submitReply,
      pushState: (url, sheetId, entryId) => {
        knownSheets.add(sheetId);
        const state = { omchhExcelSheet: sheetId, omchhExcelEntry: entryId };
        if (url !== win.location.href) win.history.pushState({ omchhExcel: 1, omchhExcelDepth: historyDepth(win) + 1, ...state }, "", url);
        else win.history.replaceState({ ...win.history.state, ...state }, "", url);
      },
      replaceState: (url, sheetId, entryId) => {
        knownSheets.add(sheetId);
        win.history.replaceState({ ...win.history.state, omchhExcelSheet: sheetId, omchhExcelEntry: entryId }, "", url);
      },
      canGoBack: () => historyDepth(win) > 0,
      goBack: () => win.history.back(),
      currentUrl: () => win.location.href,
      openOriginal: (url, newTab) => openOriginal(win, url, newTab),
      restoreOriginal: restore ? restoreOriginal : undefined,
      onEnterForum: () => { restore = undefined; },
      setTitle: (title) => { stopTitle(); stopTitle = guardTitle(doc, title); },
      onReady: () => { frame.style.visibility = ""; removeSkeleton(doc); frame.focus(); }
    });
    win.addEventListener("popstate", onPopState);
  });
}
