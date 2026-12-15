// 网格数据模型：把论坛页面与导入工作簿统一成“行 × 列 + 样式 + 合并”，由 renderGrid 画成 Excel 网格
import type { ArticlePage, ForumIndexPage, NavLink, PortalListPage, Post, SearchPage, ThreadDetailPage, ThreadListPage } from "../model";
import type { CellStyle, WbMerge, WbSheet } from "../workbook/model";
import { buildList } from "./list-model";

/** url：单元格自己的链接（频道导航这类一行多链接），优先于所在行的 url */
export interface GridCell {
  text: string; formula?: string; style?: CellStyle; url?: string;
  action?: "original" | "back" | "search" | "login";
  comment?: boolean; newMark?: boolean; tip?: string;
  /** 数据条占单元格宽度的比例，0 到 1 */
  bar?: number;
  filter?: { active?: boolean; sort?: "asc" | "desc" };
}
/** key：楼层 pid / 帖子 tid；url：激活（双击 / Enter）时的导航目标 */
export interface GridRow {
  cells: Array<GridCell | undefined>; height?: number; key?: string; url?: string;
  tid?: string; replies?: number | null;
}
/** flexColumn：窗口不够宽时收窄的主文本列（标题 / 摘要），其余列宽度不变 */
export interface GridModel {
  columns: { width: number }[]; rows: GridRow[]; merges: WbMerge[]; frozenRows: number; frozenCols: number; flexColumn?: number;
  /** 明细占 start 到 end（含），后一行放汇总和展开按钮 */
  outline?: { groups: { start: number; end: number; collapsed: boolean }[] };
}

export const ROW_HEADER_PX = 40;
const FLEX_MIN_PX = 160;

const TITLE: CellStyle = { bold: true, fontSize: 14 };
const HEAD: CellStyle = { bold: true, fill: "#dde9e1" };
const NUMBER: CellStyle = { hAlign: "right" };

export function columnLabel(index: number): string {
  let cursor = index;
  let label = "";
  do {
    label = String.fromCharCode(65 + (cursor % 26)) + label;
    cursor = Math.floor(cursor / 26) - 1;
  } while (cursor >= 0);
  return label;
}

export function cellAddress(r: number, c: number): string {
  return `${columnLabel(c)}${r + 1}`;
}

const str = (value: string | null | undefined): GridCell => ({ text: value ?? "" });
const num = (value: number): GridCell => ({ text: String(value), style: NUMBER });

/**
 * 主文本列宽：让所有数据列刚好放进网格可视宽度（扣掉行号列与 2px 边线）；
 * 只收窄不加宽，最窄 160px；宽度未知（尚未布局）时保持设计宽度。
 */
export function fitFlexColumn(columns: { width: number }[], flexIndex: number, hostWidth: number): number {
  const design = columns[flexIndex]?.width ?? FLEX_MIN_PX;
  if (hostWidth <= 0) return design;
  const others = columns.reduce((sum, column, index) => (index === flexIndex ? sum : sum + column.width), 0);
  return Math.min(design, Math.max(FLEX_MIN_PX, hostWidth - ROW_HEADER_PX - others - 2));
}

const LINK: CellStyle = { color: "#0563c1", underline: true };
const BASE = "https://www.chiphell.com/";
export const NOTICE_URL = BASE + "home.php?mod=space&do=notice";
export const LOGIN_URL = BASE + "member.php?mod=logging&action=login";
const link = (target: NavLink): GridCell => ({ text: target.name, url: target.url, style: LINK });

/** 报表骨架：第 1 行合并标题、第 2 行表头，二者冻结 */
function frame(title: string, headers: string[], widths: number[], flexColumn?: number) {
  const span = headers.length - 1;
  return {
    columns: widths.map((width) => ({ width })),
    rows: [
      { cells: [{ text: title, style: TITLE }] },
      { cells: headers.map((text) => ({ text, style: HEAD })) }
    ] as GridRow[],
    merges: [{ r1: 0, c1: 0, r2: 0, c2: span }] as WbMerge[],
    frozenRows: 2,
    frozenCols: 0,
    ...(flexColumn === undefined ? {} : { flexColumn })
  };
}

export function forumIndexGrid(page: ForumIndexPage): GridModel {
  const widths = [220, 64, 76, 92, 132];
  const columns = Array.from({ length: Math.max(15, ...page.channels.map((ch) => 1 + ch.subs.length)) },
    (_, i) => ({ width: widths[i] ?? 72 }));
  const rows: GridRow[] = [];
  const section = (labels: string[], count = 5) => rows.push({
    cells: Array.from({ length: count }, (_, i) => ({
      text: labels[i] ?? "", style: { ...HEAD, fill: "#dce9e1", borderBottom: "1px solid #8fb59c",
        ...(labels.length === 5 && i > 0 && i < 4 ? NUMBER : {}) }
    }))
  });
  const quick = (cell: GridCell, description: string) => rows.push({
    cells: [cell, { text: description, style: { color: "#605e5c" } }]
  });
  section(["快速访问"]);
  const guide = (view: string, name: string) => link({ name, url: BASE + "forum.php?mod=guide&view=" + view });
  quick(guide("new", "导读　最新主题"), "全站最新发表的主题");
  quick(guide("hot", "导读　热门"), "近期回复最多的主题");
  quick(guide("digest", "导读　精华"), "最近被加入精华的主题");
  const personal = (name: string, url: string): GridCell => page.guest ? { text: name, action: "login" } : link({ name, url });
  quick(personal("提醒", NOTICE_URL), page.guest ? "需要登录" : page.unread ? page.unread + " 条未读：回复、点评、评分" : "没有未读");
  quick(personal("我的收藏", BASE + "home.php?mod=space&do=favorite&view=me"), page.guest ? "需要登录" : "收藏的主题");
  quick({ text: "搜索…", action: "search" }, "也可以直接在标题栏的搜索框输入（Alt+Q）");
  rows.push({ cells: [] });

  const count = (n: number | null): GridCell => ({ text: n?.toLocaleString("en-US") ?? "", style: NUMBER });
  for (const category of page.categories) {
    section([category.name, "今日", "主题", "帖子", "最后发表"]);
    for (const forum of category.forums) {
      rows.push({
        key: forum.fid, url: forum.url,
        cells: [link(forum), count(forum.today), count(forum.threads), count(forum.posts),
          { text: forum.lastPostAt ?? "", tip: forum.lastPostBy ?? undefined }]
      });
    }
    rows.push({ cells: [] });
  }
  if (page.channels.length) {
    section(["频道", "栏目"], columns.length);
    for (const channel of page.channels) rows.push({ cells: [link(channel), ...channel.subs.map(link)] });
  }
  return { columns, rows, merges: [], frozenRows: 0, frozenCols: 0 };
}

export function threadListGrid(page: ThreadListPage): GridModel { return buildList([page]); }
export function portalListGrid(page: PortalListPage): GridModel { return buildList([page]); }
export function searchGrid(page: SearchPage): GridModel { return buildList([page]); }

/** 门户文章保留原来的四列短摘要。 */
function articleSummary(post: Post): string {
  if (post.locked) return "（内容已屏蔽）";
  const first = post.blocks.find((block) => block.kind === "text" || block.kind === "quote");
  if (first && "text" in first) {
    const flat = first.text.replace(/\s+/g, " ");
    return flat.length > 40 ? `${flat.slice(0, 40)}…` : flat;
  }
  return post.blocks.some((block) => block.kind === "image") ? "[图片]" : "";
}

export function threadDetailRows(posts: Post[]): GridRow[] {
  return posts.map((post) => ({
    key: post.pid,
    cells: [post.label ? { text: post.label, style: NUMBER } : num(post.floor), str(post.author), { text: articleSummary(post), comment: true }, str(post.postedAt)]
  }));
}

export function threadDetailGrid(page: ThreadDetailPage): GridModel { return buildList([page]); }

/** 门户正文一行，每条评论一行，内容在批注窗格。 */
export function articleGrid(page: ArticlePage): GridModel {
  const grid = frame(page.title || "文章", ["楼层", "作者", "摘要", "时间"], [56, 120, 320, 130], 2);
  grid.rows.push(...threadDetailRows(page.posts));
  return grid;
}

export function workbookGrid(sheet: WbSheet, styles: CellStyle[]): GridModel {
  const rows: GridRow[] = Array.from({ length: sheet.rowCount }, (_, r) => ({ cells: [], height: sheet.rowHeights[r] }));
  for (const cell of sheet.cells) {
    const row = rows[cell.r];
    if (!row) continue;
    row.cells[cell.c] = {
      text: cell.text,
      ...(cell.formula ? { formula: cell.formula } : {}),
      ...(cell.s !== undefined && styles[cell.s] ? { style: styles[cell.s] } : {})
    };
  }
  return {
    columns: sheet.colWidths.map((width) => ({ width })),
    rows,
    merges: sheet.merges,
    frozenRows: sheet.frozenRows,
    frozenCols: sheet.frozenCols
  };
}
