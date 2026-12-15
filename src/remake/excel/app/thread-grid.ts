import type { Post, ThreadDetailPage } from "../model";
import type { GridCell, GridModel, GridRow } from "./grid-model";

const right = { hAlign: "right" } as const;
const grey = { color: "#8a8886" };

export function threadMeta(page: ThreadDetailPage): string {
  return [
    page.forumName, page.category,
    page.views == null ? "" : "查看 " + page.views.toLocaleString("en-US"),
    page.replies == null ? "" : "回复 " + page.replies.toLocaleString("en-US"),
    page.pageInfo.totalPages > 1 ? "共 " + page.pageInfo.totalPages + " 页" : ""
  ].filter(Boolean).join("　");
}

/** 引用里的原话不应挤掉层主自己的文字。单元格截短，编辑栏仍能读到完整摘要。 */
export function postSummary(post: Post): string {
  if (post.locked) return "（该回复已被屏蔽）";
  const text = post.blocks.map((block) => {
    switch (block.kind) {
      case "text": case "link": case "code": case "hidden": return block.text;
      default: return "";
    }
  }).join(" ").replace(/\s+/g, " ").trim();
  if (text) return text;
  const count = post.blocks.filter((b) => b.kind === "image").length;
  if (count) return "[图片 ×" + count + "]";
  const first = post.blocks[0];
  switch (first?.kind) {
    case "video": return "[视频]";
    case "attachment": return "[附件] " + first.name;
    case "table": return "[表格]";
    case "quote": return first.text.replace(/\s+/g, " ").trim();
    default: return "";
  }
}

export function postRow(post: Post, postedAt: string): GridRow {
  const summary = postSummary(post);
  // 站点可同时给多种积分，不能把“门户文章”等分值叠加到邪恶指数。
  const primary = post.ratings?.filter((row) => !row.metric || row.metric === "邪恶指数");
  const score = post.score ?? (primary?.length ? primary.reduce((sum, row) => sum + row.score, 0) : null);
  const comments = post.comments?.length ?? 0;
  const images = post.blocks.filter((b) => b.kind === "image").length;
  return {
    key: post.pid,
    cells: [
      { text: String(post.floor), style: right },
      { text: post.author },
      { text: summary.length > 120 ? summary.slice(0, 120) + "…" : summary, formula: summary,
        comment: comments > 0 || score !== null || !!post.ratings?.length, style: post.locked ? grey : undefined },
      { text: images ? String(images) : "", style: right },
      { text: score == null ? "" : (score > 0 ? "+" : "") + score, style: { ...right, color: "#a80000" } },
      { text: comments ? String(comments) : "", style: right },
      { text: postedAt }
    ]
  };
}

const numeric = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?$/;

export function tableGrid(rows: string[][]): GridModel {
  const widths: number[] = [];
  const header = rows.length > 1 && rows[0].length > 0 && rows[0].every((v) => v.trim() && Number.isNaN(parseFloat(v)));
  const data = rows.map((values, i) => {
    const cells = values.map((text, c): GridCell => {
      widths[c] = Math.min(220, Math.max(widths[c] ?? 64, text.length * 14 + 16));
      if (header && !i) return { text, style: { bold: true, fill: "#d9e7dd", borderBottom: "1px solid #8fb59c" } };
      return { text, style: numeric.test(text) || /^\d+(?:\.\d+)?\/(?:㎡|m²)$/.test(text) ? right : undefined };
    });
    return { key: String(i), cells };
  });
  return { rows: data, columns: widths.map((width) => ({ width })), frozenRows: header ? 1 : 0, frozenCols: 0, merges: [] };
}

export function tableTsv(rows: string[][]): string {
  return rows.map((row) => row.map((text) => {
    // 帖子内容不受信任，粘贴到桌面 Excel 时不能把文本当公式执行。
    if (/^\s*[=+@-]/.test(text) && !numeric.test(text.trim())) text = "'" + text;
    return /[\t\r\n"]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
  }).join("\t")).join("\n");
}
