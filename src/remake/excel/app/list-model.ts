// 列表先把各页转换为同一套格子，再统一筛选、排序、分组。分隔行与表头不参与计数。
import type { ExcelPage, FavPage, GuidePage, NotificationsPage, PortalListPage, SearchPage, ThreadDetailPage, ThreadListPage } from "../model";
import type { GridCell, GridModel, GridRow } from "./grid-model";
import { postRow, threadMeta } from "./thread-grid";

export type ListPage = ThreadDetailPage | ThreadListPage | GuidePage | SearchPage | PortalListPage | NotificationsPage | FavPage;
// 帖内表格只有当前 iframe 能访问，永远不作为宿主页面传输。
export type ListSource = ListPage | { kind: "table"; grid: GridModel };
export interface ListState {
  filters: Map<number, Set<string>>;
  sort: { c: number; dir: "asc" | "desc" } | null;
  pinCollapsed: boolean;
  filterButtons: boolean;
}

export interface ListModel extends GridModel {
  total: number;
  shown: number;
  headerRow: number;
  mainColumn: number;
  filterValues(c: number): Map<string, number>;
}

export function defaultListState(): ListState {
  return { filters: new Map(), sort: null, pinCollapsed: true, filterButtons: true };
}

const layouts = {
  "thread-detail": { headers: ["楼层", "作者", "内容", "图片", "评分", "点评", "时间"],
    widths: [52, 124, 900, 48, 60, 48, 132], main: 2 },
  "thread-list": { headers: ["分类", "标题", "作者", "发表", "回复", "查看", "最后回复", "最后发表"],
    widths: [84, 820, 108, 92, 60, 80, 124, 108], main: 1 },
  guide: { headers: ["版块", "标题", "回复", "查看", "最后回复", "最后发表"], widths: [112, 820, 60, 80, 124, 108], main: 1 },
  search: { headers: ["标题", "版块", "作者", "发表", "回复", "查看", "摘要"], widths: [640, 112, 104, 92, 56, 64, 640], main: 0 },
  notice: { headers: ["时间", "类型", "内容", "来自"], widths: [132, 64, 760, 132], main: 2 },
  fav: { headers: ["标题", "收藏时间"], widths: [820, 132], main: 0 },
  "portal-list": { headers: ["标题", "分类", "发布时间", "摘要"], widths: [360, 90, 130, 420], main: 0 }
};

export function isListPage(page: ExcelPage | null): page is ListPage {
  return !!page && Object.hasOwn(layouts, page.kind);
}

const grey = { color: "#605e5c" };
const right = { hAlign: "right" } as const;
const str = (value: string | null): GridCell => ({ text: value ?? "" });
const count = (value: number | null): GridCell => ({ text: value?.toLocaleString("en-US") ?? "", style: right });
const date = (value: string | null) => (value ?? "").replace(/^(\d{4})-(\d{1,2})-(\d{1,2})/,
  (_, year, month, day) => year + "-" + month.padStart(2, "0") + "-" + day.padStart(2, "0"));

interface RecordRow extends GridRow { pinned?: boolean; views?: number | null }

export function listRows(page: ListSource): RecordRow[] {
  switch (page.kind) {
    case "thread-detail": return page.posts.map((post) => postRow(post, date(post.postedAt)));
    case "table": return page.grid.rows.slice(page.grid.frozenRows);
    case "thread-list": case "guide":
      return page.threads.map((item) => {
        const cells = [str("forumName" in item ? item.forumName : item.category ?? null), str(item.title)];
        if (page.kind === "thread-list") cells.push(str(item.author), str(date(item.createdAt).slice(0, 10)));
        cells.push(count(item.replies), count(item.views), str(date(item.lastPostAt)), str(item.lastPostBy));
        return {
          key: item.tid, tid: item.tid, url: item.url, cells,
          replies: item.replies, views: item.views, pinned: page.kind === "thread-list" && item.pinned
        };
      });
    case "search":
      return page.results.map((item) => ({
        key: item.tid, tid: item.tid, url: item.url, replies: item.replies, views: item.views,
        cells: [str(item.title), str(item.forumName), str(item.author), str(date(item.postedAt).slice(0, 10)),
          count(item.replies), count(item.views), { text: item.snippet, style: { color: "#7f7f7f", italic: true } }]
      }));
    case "notice":
      return page.notices.map(({ id, time, type, content, from, url, unread }) => ({
        key: id, url: url ?? undefined,
        cells: [time ?? "", type, content, from].map((text, index) => ({
          text, style: { bold: unread }, newMark: unread && index === 0,
          url: index === 2 && url ? url : undefined
        }))
      }));
    case "fav":
      return page.favorites.map(({ tid, title, url, time }) => ({
        key: tid, tid, url, cells: [{ text: title, url }, { text: time ?? "" }]
      }));
    case "portal-list":
      return page.articles.map((article) => ({
        key: article.aid, url: article.url,
        cells: [str(article.title), { text: article.category ?? "", url: article.categoryUrl ?? undefined },
          str(article.postedAt), str(article.summary)]
      }));
  }
}

function topRows(page: ListSource): GridRow[] {
  if (page.kind === "thread-detail") return [
    { height: 26, cells: [{ text: page.title || "帖子", style: { bold: true, fontSize: 13 } }] },
    { cells: [{ text: threadMeta(page), style: grey }] }
  ];
  if (page.kind === "portal-list") return [{ cells: [{ text: page.name || "文章列表", style: { bold: true, fontSize: 14 } }] }];
  if (page.kind !== "search") return [];
  const total = page.total == null ? "" : "约 " + page.total.toLocaleString("en-US") + " 个结果　";
  const pages = "第 " + page.pageInfo.page + " / " + page.pageInfo.totalPages + " 页";
  return [
    { height: 26, cells: [{ text: page.keyword ? "搜索：" + page.keyword : "搜索", style: { bold: true, fontSize: 13 } }] },
    { cells: [{ text: page.keyword || page.results.length ? total + pages : "在标题栏的搜索框输入关键词（Alt+Q）", style: grey }] }
  ];
}

function value(row: GridRow, c: number): string { return row.cells[c]?.text ?? ""; }

function numericValue(text: string): number {
  return (parseFloat(text.replaceAll(",", "")) || 0) / (text.endsWith("%") ? 100 : 1);
}

export function buildList(pages: ListSource[], state = defaultListState(), read: (tid: string) => number | undefined = () => undefined): ListModel {
  const first = pages[0];
  const { headers, widths, main } = first.kind === "table" ? {
    headers: first.grid.columns.map((_, c) => first.grid.rows[0]?.cells[c]?.text ?? ""),
    widths: first.grid.columns.map((column) => column.width), main: 0
  } : layouts[first.kind];
  const rows = topRows(first);
  const emptySearch = first.kind === "search" && !first.keyword && !first.results.length;
  const headerRow = emptySearch || (first.kind === "table" && !first.grid.frozenRows) ? -1 : rows.length;
  const model: ListModel = {
    columns: widths.map((width) => ({ width })), rows, headerRow, mainColumn: main,
    flexColumn: first.kind === "table" ? undefined : first.kind === "portal-list" ? 3 : main,
    frozenRows: headerRow + 1, frozenCols: 0,
    merges: first.kind === "portal-list" || first.kind === "thread-detail"
      ? [{ r1: 0, c1: 0, r2: 0, c2: headers.length - 1 }] : [],
    total: 0, shown: 0, filterValues
  };
  const data: RecordRow[] = [];
  if (emptySearch) return model;
  const numeric = (c: number) => first.kind === "table"
    ? first.grid.rows.every((row, r) => r < first.grid.frozenRows || !value(row, c) || row.cells[c]?.style?.hAlign === "right")
    : ["回复", "查看", "楼层", "图片", "评分", "点评"].includes(headers[c]);
  if (headerRow >= 0) rows.push({ cells: headers.map((text, c) => ({
    text, style: { bold: true, fill: "#dce9e1", borderBottom: "1px solid #8fb59c", ...(numeric(c) ? right : {}) },
    filter: state.filterButtons ? { active: state.filters.has(c), sort: state.sort?.c === c ? state.sort.dir : undefined } : undefined
  })) });

  // 置顶和翻页间发生新回复的帖子可能跨页重复。以首次出现的位置为准。
  const seen = new Set<string>();
  const pinned: RecordRow[] = [];
  const normal: { row: RecordRow; page: number }[] = [];
  const filters = [...state.filters];
  let maxViews = 10;
  for (const page of pages) {
    for (const row of listRows(page)) {
      const id = page.kind === "thread-detail" ? row.key : row.tid;
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      data.push(row);
      maxViews = Math.max(maxViews, row.views ?? 0);
      if (filters.some(([c, selected]) => !selected.has(value(row, c)))) continue;
      if (row.pinned) pinned.push(row);
      else normal.push({ row, page: page.kind === "table" ? 1 : page.pageInfo.page });
    }
  }
  model.total = data.length;
  model.shown = pinned.length + normal.length;
  function filterValues(c: number): Map<string, number> {
    const counts = new Map<string, number>();
    if (first.kind === "thread-list" && c === 0) {
      for (const type of first.categories ?? []) if (type.id) counts.set(type.name, 0);
    }
    for (const row of data) {
      const key = value(row, c);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }

  const views = headers.indexOf("查看");
  const scale = Math.log10(maxViews);
  function paint(row: RecordRow): void {
    if (row.views != null) row.cells[views]!.bar = Math.max(0.04, Math.log10(Math.max(1, row.views)) / scale);
    const previous = row.tid ? read(row.tid) : undefined;
    if (previous === undefined) return;
    const title = row.cells[main]!;
    title.style = { ...title.style, color: "#7f7f7f" };
    if (row.replies != null && row.replies > previous) {
      title.newMark = true;
      title.tip = "上次看过后有 " + (row.replies - previous) + " 条新回复";
    }
  }
  if (pinned.length) {
    const start = rows.length;
    for (const row of pinned) { paint(row); rows.push(row); }
    model.outline = { groups: [{ start, end: rows.length - 1, collapsed: state.pinCollapsed }] };
    rows.push({ cells: [undefined, { text: "置顶主题（" + pinned.length + " 条）", style: grey }] });
  }
  // 远处的回执楼层可能先于中间页到达，补齐后按原帖顺序展示。
  if (first.kind === "thread-detail" && !state.sort) {
    normal.sort((a, b) => a.page - b.page || Number(value(a.row, 0)) - Number(value(b.row, 0)));
  }
  if (state.sort) {
    const { c, dir } = state.sort;
    const number = numeric(c);
    normal.sort((a, b) => {
      const x = value(a.row, c), y = value(b.row, c);
      const diff = number ? numericValue(x) - numericValue(y) : x.localeCompare(y, "zh-CN");
      return dir === "asc" ? diff : -diff;
    });
  }
  let lastPage = first.kind === "table" ? 1 : first.pageInfo.page;
  for (const { row, page } of normal) {
    if (!state.sort && page !== lastPage) {
      const marker = { text: "第 " + page + " 页", style: grey };
      rows.push({ cells: first.kind === "thread-detail" ? [undefined, undefined, marker] : [marker] });
    }
    lastPage = page;
    paint(row);
    rows.push(row);
  }
  if (!model.shown) rows.push({ cells: [{ text: model.total ? "没有符合条件的记录" : "这个列表现在是空的", style: grey }] });
  return model;
}
