// 每个宿主实例只服务一个标签页。缓存与进行中的请求都不离开当前文档。
import type { ExcelPage } from "../model";
import { idFromHref, safeLink } from "../parse/common";
import { detectExcelRoute } from "../parse/route";

export interface Loaded { url: string; page: ExcelPage }
export const PAGE_LIMIT = 40;
const FRESH_MS = 5 * 60_000;
const ORIGIN = "https://www.chiphell.com";

function canPrefetch(href: string, kind: "thread" | "next"): boolean {
  const target = safeLink(href, ORIGIN);
  if (!target) return false;
  const url = new URL(target);
  const query = url.searchParams;
  if (url.origin !== ORIGIN || query.has("action") || query.has("goto") || query.has("op")) return false;
  const route = detectExcelRoute(url);
  if (kind === "thread") {
    return route === "thread-detail" && (/^\/thread-\d+-1-\d+\.html$/.test(url.pathname) ||
      (url.pathname === "/forum.php" && /^\d+$/.test(query.get("tid") ?? "") && (query.get("page") ?? "1") === "1"));
  }
  // 帖子续页和列表共用额度。排除提醒、收藏和会触发新搜索的地址。
  if (route === "thread-detail") {
    const number = url.pathname.match(/^\/thread-\d+-(\d+)-\d+\.html$/)?.[1] ?? query.get("page");
    return !!idFromHref(url.href, "thread") && !!number && /^\d+$/.test(number) && Number(number) > 1;
  }
  if (route === "search" && (!query.has("searchid") || query.has("srchtxt"))) return false;
  const page = url.pathname.match(/^\/forum-\d+-(\d+)\.html$/)?.[1] ?? query.get("page");
  return ["thread-list", "guide", "search", "portal-list"].includes(route) && Number(page) > 1;
}

export class PageCache {
  private entries = new Map<string, { loaded: Loaded; at: number; requested: string }>();
  private pending = new Map<string, Promise<Loaded>>();
  private prefetching = 0;

  constructor(private fetchPage: (url: string) => Promise<Loaded>) {}

  get(url: string) {
    // 搜索、定位到回帖等请求可能重定向；原地址和落地地址共用一个容量名额。
    const entry = this.entries.get(url) ?? [...this.entries.values()].find((item) => item.requested === url);
    if (!entry) return;
    this.entries.delete(entry.loaded.url);
    this.entries.set(entry.loaded.url, entry);
    return { loaded: entry.loaded, fresh: Date.now() - entry.at < FRESH_MS };
  }

  request(url: string, initial?: () => Promise<Loaded>): Promise<Loaded> {
    const existing = this.pending.get(url);
    if (existing) return existing;
    const request = Promise.resolve().then(() => initial ? initial() : this.fetchPage(url)).then((loaded) => {
      // 回帖或宿主销毁后，即便旧请求才返回，也不能把旧内容重新写入。
      if (this.pending.get(url) === request && loaded.page.kind !== "message") {
        this.entries.delete(loaded.url);
        this.entries.set(loaded.url, { loaded, requested: url, at: Date.now() });
        if (this.entries.size > PAGE_LIMIT) this.entries.delete(this.entries.keys().next().value!);
      }
      return loaded;
    }).finally(() => {
      if (this.pending.get(url) === request) this.pending.delete(url);
    });
    this.pending.set(url, request);
    return request;
  }

  prefetch(url: string, kind: "thread" | "next"): void {
    if (this.prefetching >= 2 || this.pending.has(url) || !canPrefetch(url, kind) || this.get(url)?.fresh) return;
    // 两个名额满时放弃新提示，避免用户快速浏览后继续排队请求。
    this.prefetching++;
    void this.request(url).catch(() => undefined).finally(() => { this.prefetching--; });
  }

  invalidateThread(tid: string): void {
    for (const [url, { loaded }] of this.entries) {
      if (loaded.page.kind === "thread-detail" && loaded.page.tid === tid) this.entries.delete(url);
    }
    for (const url of this.pending.keys()) {
      if (idFromHref(url, "thread") === tid || new URL(url).searchParams.get("ptid") === tid) this.pending.delete(url);
    }
  }

  clear(): void {
    this.entries.clear();
    this.pending.clear();
  }
}
