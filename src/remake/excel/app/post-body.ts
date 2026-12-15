import type { Post, PostBlock } from "../model";
import { columnLabel } from "./grid-model";
import { icon } from "./icons";
import { postImage, releaseImages } from "./image-loader";
import { tableTsv } from "./thread-grid";

export interface BodyActions {
  onOpen?(url: string, event?: MouseEvent): void;
  onTable?(rows: string[][]): void;
  onCopy?(text: string): void;
  onOriginal?(url: string, event: MouseEvent): void;
  onDownload?(url: string): void;
}

export type ImageBlock = Extract<PostBlock, { kind: "image" }>;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", ...children: (Node | string)[]) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...children);
  return node;
}

export function action(cls: string, label: string, run: (event: MouseEvent) => void, glyph?: string) {
  const button = el("button", cls, label);
  button.type = "button";
  if (glyph) button.prepend(icon(glyph, 14));
  button.onclick = run;
  return button;
}

const COLORS = ["#c43e1c", "#2b6cc4", "#217346", "#8764b8", "#ca5010", "#038387", "#b4009e", "#498205", "#986f0b", "#0078d4"];

export function avatar(author: string, small = false) {
  let hash = 0;
  for (const ch of author) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  const initial = Array.from(author.trim())[0]?.toUpperCase() || "?";
  const badge = el("span", small ? "av is-sm" : "av xl-avatar", initial);
  badge.style.backgroundColor = COLORS[hash % COLORS.length];
  badge.setAttribute("aria-hidden", "true");
  return badge;
}

function miniTable(rows: string[][], actions: BodyActions) {
  const count = rows.reduce((n, row) => Math.max(n, row.length), 0);
  const table = el("table");
  const heading = table.createTHead().insertRow();
  heading.append(el("th"));
  for (let i = 0; i < count; i++) heading.append(el("th", "", columnLabel(i)));
  const body = table.createTBody();
  rows.forEach((data, i) => {
    const tr = body.insertRow();
    if (!i && rows.length > 1 && data.every((v) => v && Number.isNaN(parseFloat(v)))) tr.className = "h";
    tr.append(el("td", "rn", String(i + 1)));
    for (let j = 0; j < count; j++) {
      const text = data[j] ?? "";
      const cell = el("td", "", text);
      if (/^[+-]?\d[\d.,/+%㎡-]*$/.test(text)) cell.style.textAlign = "right";
      tr.append(cell);
    }
  });
  const bar = el("div", "ta", rows.length + " 行 × " + count + " 列");
  if (actions.onTable) bar.append(action("", "在新工作表中打开", () => actions.onTable?.(rows), "newSheet"));
  if (actions.onCopy) bar.append(action("", "复制", () => actions.onCopy?.(tableTsv(rows)), "copy"));
  return el("div", "rd-table", el("div", "tw", table), bar);
}

function link(block: Extract<PostBlock, { kind: "link" }>, actions: BodyActions) {
  const anchor = el("a", "", block.text || block.url);
  const url = URL.parse(block.url);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) return anchor;
  if (url.origin !== "https://www.chiphell.com") {
    anchor.className = "is-ext";
    anchor.append(" ↗");
  }
  anchor.href = anchor.title = url.href;
  anchor.rel = "noopener noreferrer";
  anchor.target = "_blank";
  const open = (event: MouseEvent) => {
    event.preventDefault();
    actions.onOpen?.(url.href, event);
  };
  anchor.onclick = open;
  anchor.onauxclick = (event) => { if (event.button === 1) open(event); };
  return anchor;
}

export function renderBody(body: HTMLElement, post: Post, visible: boolean, actions: BodyActions, open: (block: ImageBlock) => void) {
  releaseImages(body);
  body.replaceChildren();
  if (post.locked) {
    body.append(el("p", "muted", "（内容已屏蔽）"));
    return;
  }
  let line: HTMLParagraphElement | undefined;
  for (const block of post.blocks) {
    if (block.kind === "link" || block.kind === "text") {
      if (!line) { line = el("p"); body.append(line); }
      if (block.kind === "link") line.append(link(block, actions));
      else {
        const lines = block.text.split(/\n+/);
        line.append(lines[0]);
        for (const text of lines.slice(1)) {
          line = el("p", "", text);
          body.append(line);
        }
      }
      continue;
    }
    line = undefined;
    switch (block.kind) {
      case "image":
        body.append(postImage(block, visible, () => open(block)));
        break;
      case "quote": {
        const quote = el("div", "rd-quote xl-quote", block.text);
        if (block.author) quote.prepend(el("strong", "xl-quote-head", block.author + " 写道"));
        body.append(quote);
        break;
      }
      case "code": body.append(el("pre", "rd-code", block.text)); break;
      case "table": body.append(miniTable(block.rows, actions)); break;
      case "hidden": body.append(el("p", "rd-hide", block.text)); break;
      case "video": {
        const button = action("", "在浏览器中打开", (e) => actions.onOriginal?.(block.url, e));
        button.onauxclick = (e) => { if (e.button === 1) actions.onOriginal?.(block.url, e); };
        body.append(el("div", "rd-video", icon("play", 22), el("span", "v-t", "哔哩哔哩视频　" + block.bvid), button));
        break;
      }
      case "attachment": {
        const download = action("", block.name, () => actions.onDownload?.(block.url), "clip");
        const details = [block.size, block.downloads === null ? "" : "下载 " + block.downloads + " 次"];
        body.append(el("div", "rd-att", download, el("small", "", details.filter(Boolean).join("　"))));
        break;
      }
    }
  }
}

const signed = (value: number) => (value > 0 ? "+" : "") + value;

export function appendFeedback(card: HTMLElement, post: Post) {
  if (post.locked) return;
  if (post.ratings?.length) {
    // 同一人可给多种积分。人数按作者去重，非主列分数不能算进邪恶指数。
    const totals = new Map<string, number>();
    const users = new Map<string, Map<string, number>>();
    for (const r of post.ratings) {
      const metric = r.metric || "邪恶指数";
      const scores = users.get(r.author) ?? new Map<string, number>();
      scores.set(metric, r.score);
      users.set(r.author, scores);
      totals.set(metric, (totals.get(metric) ?? 0) + r.score);
    }
    if (post.score != null) totals.set("邪恶指数", post.score);
    const summary = el("summary", "", icon("caret", 12), "评分　" + users.size + " 人");
    const table = el("table", "rate-t");
    const heading = table.createTHead().insertRow();
    heading.append(el("th", "", "用户"));
    for (const [metric, sum] of totals) {
      summary.append(el("span", "k", metric), el("span", "v", signed(sum)));
      heading.append(el("th", "", metric));
    }
    const body = table.createTBody();
    for (const [author, scores] of users) {
      const tr = body.insertRow();
      tr.append(el("td", "", author));
      for (const metric of totals.keys()) tr.append(el("td", "n", scores.has(metric) ? signed(scores.get(metric)!) : ""));
    }
    card.append(el("details", "rd-sec", summary, table));
  }
  if (post.comments?.length) {
    const section = el("div", "dp", el("div", "dp-label", "点评　" + post.comments.length));
    for (const c of post.comments) {
      section.append(el("div", "dp-item", avatar(c.author, true),
        el("div", "dp-h", el("strong", "", c.author), el("span", "", c.time ?? "")), el("div", "dp-b", c.text)));
    }
    card.append(section);
  }
}
