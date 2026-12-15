import type { ExcelPage } from "../model";
import type { ForumView, ForumSnapshot } from "./forum-view";
import type { RibbonTab, ShellMessage } from "./shell";
import type { WorkbookView } from "./workbook-view";

interface SheetState {
  name: string;
  address: string;
  formula: string;
  value: string;
  query: string;
  tab: RibbonTab;
}

export interface DataSheet extends SheetState {
  kind: "workbook" | "table";
  view: WorkbookView;
}

export interface ForumSheet extends SheetState {
  kind: "forum";
  id: number;
  view: ForumView;
  history: ForumHistory;
  message: ShellMessage | null;
  pageBar?: ShellMessage;
  cancelRetry?: () => void;
  unread?: number;
  refreshRead?: boolean;
  markWhenVisible?: boolean;
  pending: { append: boolean; index?: number; refresh?: boolean } | null;
  requestId: number;
}

export type Sheet = ForumSheet | DataSheet;

export function freeName(names: string[], prefix = "Sheet"): string {
  const taken = new Set(names.map((name) => name.toLowerCase()));
  for (let n = 1; ; n++) {
    const name = prefix + n;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

export function pageTitle(page: ExcelPage): string {
  switch (page.kind) {
    case "forum-index": return "版块列表";
    case "thread-list": return page.forumName;
    case "portal-list": return page.name;
    case "search": return page.keyword ? "搜索“" + page.keyword + "”" : "搜索";
    case "message": return "提示页";
    case "guide": return "导读　" + ({ new: "最新主题", hot: "热门", digest: "精华" })[page.view];
    case "notice": return "提醒";
    case "fav": return "我的收藏";
    default: return page.title;
  }
}

export function pageStatus(view: ForumView): string {
  const { page, pager } = view;
  if (!page) return "";
  if (page.kind === "message") return "提示页";
  if (page.kind === "post") return "受保护的视图　只读";
  if (page.kind === "space" || page.kind === "generic") return "通用表格视图　" + page.title;
  const stats = view.list?.filtered ? "在 " + view.list.model.total + " 条记录中找到 " + view.list.model.shown + " 个　" : "";
  const name = page.kind === "notice" && page.unread ? "提醒　" + page.unread + " 条未读" : pageTitle(page);
  if (!pager || pager.last.totalPages <= 1) return stats + name;
  const first = pager.first.page, last = pager.last.page;
  return stats + name + "　已加载第 " + (first === last ? first : first + "–" + last) + " 页，共 " + pager.last.totalPages.toLocaleString("en-US") + " 页";
}

const RECENT_KEY = "omchhExcel:recent";
interface Visit { url: string; title: string; kind: string }

// 最近访问只跟随本标签页，刷新或临时放行原网页不清空，不保存正文和回帖数据。
export function recentPages(): Visit[] {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(RECENT_KEY) ?? "[]");
    if (Array.isArray(stored)) return stored.filter((item) =>
      typeof item?.url === "string" && typeof item.title === "string" && typeof item.kind === "string"
    ).slice(0, 12);
  } catch { /* 存储不可用或旧内容损坏时从空列表开始 */ }
  return [];
}

export function rememberPage(recent: Visit[], page: ExcelPage, url: string): void {
  const existing = recent.findIndex((item) => item.url === url);
  if (existing >= 0) recent.splice(existing, 1);
  recent.unshift({ title: pageTitle(page), url, kind: page.kind });
  recent.length = Math.min(recent.length, 12);
  try { sessionStorage.setItem(RECENT_KEY, JSON.stringify(recent)); } catch { /* 保留内存中的记录 */ }
}

// 浏览器的历史由多张表共享。功能区的前进、后退只在本表里走，成功后才移动游标。
export class ForumHistory {
  private entries: { url: string; id?: number; snapshot?: ForumSnapshot }[] = [];
  private index = -1;
  private previousSession = false;

  get canBack() { return this.index > 0 || this.previousSession; }
  get canForward() { return this.index + 1 < this.entries.length; }
  get current() { return this.entries[this.index]; }
  at(index: number) { return this.entries[index]; }
  step(direction: number) {
    const index = this.index + direction;
    const entry = this.entries[index];
    return entry ? { index, url: entry.url } : null;
  }

  visit(url: string, index: number | undefined, pop: boolean, canBack: boolean, id?: number): ForumSnapshot | undefined {
    if (pop) {
      // 浏览器允许同一地址出现多次，不能总是恢复最后一次的选区。
      const target = id === undefined ? this.entries.map((entry) => entry.url).lastIndexOf(url)
        : this.entries.findIndex((entry) => entry.id === id);
      if (target >= 0) index = target;
    }
    if (index !== undefined) {
      this.index = index;
      this.current.url = url;
    } else if (this.current?.url !== url) {
      if (this.index < 0) this.previousSession = canBack;
      this.entries.splice(++this.index, Infinity, { url });
    } else if (this.entries.length === 1) {
      this.previousSession = canBack;
    }
    this.current.id = id;
    return this.current.snapshot;
  }
}
