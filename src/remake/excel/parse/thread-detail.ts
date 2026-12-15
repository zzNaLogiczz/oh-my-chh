// 帖子详情解析：楼层元信息 + 结构化正文与点评，绝不保留原 HTML
import type { FloorReplyMode, NavLink, Post, PostBlock, ReplyForm, ThreadDetailPage } from "../model";
import { absUrl, forumIndexLink, idFromHref, parseCount, parsePageInfo, safeLink, text, timeText } from "./common";

const BLOCK_TAGS = new Set(["div", "p", "li", "ul", "ol", "table", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre"]);
const SKIP_SELECTOR = ".aimg_tip, .tip, i.pstatus, .pattl, .tattl, noscript, template";

/** 文本节点按 HTML 渲染规则压缩空白；显式换行来自 br 与块级边界 */
function normalizeText(raw: string): string {
  return raw
    .split("\n")
    .map((line) => line.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isSmiley(img: Element): boolean {
  return img.hasAttribute("smilieid") || (img.getAttribute("src") ?? "").includes("static/image/smiley/");
}

function sizeOf(el: Element | null | undefined): string {
  return text(el).match(/[\d,.]+\s*(?:[KMGT]B|Bytes?|B)\b/i)?.[0] ?? "";
}

function imageBlock(img: Element, base: string): PostBlock | null {
  const src = safeLink(img.getAttribute("zoomfile") || img.getAttribute("file") || img.getAttribute("src"), base);
  if (!src || src.includes("/static/image/common/")) return null;
  const tip = img.closest("ignore_js_op")?.querySelector(".aimg_tip");
  let name = text(tip?.querySelector("strong")) || img.getAttribute("alt") || new URL(src).pathname.split("/").pop() || "图片";
  try { name = decodeURIComponent(name); } catch { /* 文件名含孤立百分号时保留原文 */ }
  const width = Number(img.getAttribute("width") || img.getAttribute("w"));
  const height = Number(img.getAttribute("height") || img.getAttribute("h"));
  const size = sizeOf(tip?.querySelector("em"));
  return { kind: "image", src, name,
    ...(Number.isSafeInteger(width) && width > 0 ? { width } : {}),
    ...(Number.isSafeInteger(height) && height > 0 ? { height } : {}),
    ...(size ? { size } : {})
  };
}

// 老版播放器只给 aid，按 B 站 51 位 AV/BV 编码转换，无需请求外部接口。
function bvFromAid(aid: string): string | null {
  if (!/^[1-9]\d{0,15}$/.test(aid) || BigInt(aid) >= 1n << 51n) return null;
  const alphabet = "FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf";
  let value = ((1n << 51n) | BigInt(aid)) ^ 23442827791579n;
  const chars = [..."BV1000000000"];
  for (let i = 11; value; i--, value /= 58n) chars[i] = alphabet[Number(value % 58n)];
  [chars[3], chars[9]] = [chars[9], chars[3]];
  [chars[4], chars[7]] = [chars[7], chars[4]];
  return chars.join("");
}

function videoBlock(el: Element): PostBlock | null {
  // 仅匹配播放器地址并重建规范链接，绝不执行脚本或插入其中的 HTML。
  const source = el.getAttribute("src") || el.textContent;
  const player = source.match(/\/\/player\.bilibili\.com\/player\.html\?([^"'<>\s]+)/i);
  if (!player) return null;
  const params = new URLSearchParams(player[1].replaceAll("&amp;", "&"));
  const bv = params.get("bvid") ?? "";
  const bvid = /^BV[0-9a-zA-Z]{10}$/.test(bv) ? bv : bvFromAid(params.get("aid") ?? "");
  return bvid ? { kind: "video", bvid, url: "https://www.bilibili.com/video/" + bvid + "/" } : null;
}

// 表格、代码和链接整块读取，仍需剔除其中的脚本和样式；不改动放行后的真实网页。
function visibleContent(el: Element): Element {
  const selector = "script, style, noscript, template";
  if (!el.querySelector(selector)) return el;
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll(selector).forEach((node) => node.remove());
  return copy;
}

function codeText(el: Element): string {
  // Discuz 用 li 表示一行，连续的 &nbsp; 是代码的缩进，不走普通段落空白压缩。
  const lines = [...el.querySelectorAll("ol > li")];
  const raw = lines.length ? lines.map((line) => line.textContent.replace(/\n$/, "")).join("\n") : el.textContent;
  return raw.replaceAll("\u00a0", " ");
}

function quoteBlock(quote: Element, base: string): PostBlock {
  const blockquote = quote.querySelector("blockquote") ?? quote;
  const header = blockquote.querySelector("a[href*='findpost']")?.closest("font") ?? blockquote.querySelector("font[color]");
  const author = text(header).match(/^(.+?)\s+发表于\s+/)?.[1] ?? null;
  const inner = extractBlocks(blockquote, base, author ? header ?? undefined : undefined);
  const body = inner.map((b) => {
    switch (b.kind) {
      case "image": return "[图片]";
      case "table": return b.rows.map((row) => row.join(" ")).join("\n");
      case "video": return b.bvid;
      case "attachment": return b.name;
      default: return b.text;
    }
  }).join("\n");
  return { kind: "quote", author, text: normalizeText(body) };
}

export function extractBlocks(root: Element, base: string, skip?: Element): PostBlock[] {
  const blocks: PostBlock[] = [];
  let buffer = "";
  const flush = (beforeLink = false): void => {
    let value = normalizeText(buffer);
    // 链接与相邻文本在同一段内渲染，保留边界空格及显式换行。
    const afterLink = blocks.at(-1)?.kind === "link";
    if (afterLink && /^\s/.test(buffer) && (value || beforeLink)) value = (/^\s*\n/.test(buffer) ? "\n" : " ") + value;
    if (beforeLink && /\s$/.test(buffer) && value.trim()) value += /\n\s*$/.test(buffer) ? "\n" : " ";
    if (value) blocks.push({ kind: "text", text: value });
    buffer = "";
  };
  const push = (block: PostBlock) => { flush(block.kind === "link"); blocks.push(block); };

  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      buffer += (node.textContent ?? "").replace(/\s+/g, " ");
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (el === skip || tag === "style" || el.matches(SKIP_SELECTOR)) return;
    if (tag === "br") { buffer += "\n"; return; }
    if (tag === "script" || tag === "iframe" || tag === "embed") {
      const video = videoBlock(el);
      if (video) push(video);
      else if (tag !== "script") buffer += "[视频]";
      return;
    }
    if (el.matches(".locked, .attach_nopermission")) {
      // 隐藏提示中可能含登录用户名，仅保留访问条件。
      push({ kind: "hidden", text: text(el).includes("回复") ? "本帖含隐藏内容，回复后可见" : "此处内容已隐藏" });
      return;
    }
    if (el.classList.contains("quote")) { push(quoteBlock(el, base)); return; }
    if (el.matches("pre, .blockcode")) { push({ kind: "code", text: codeText(visibleContent(el)) }); return; }
    if (el.matches("table.t_table")) {
      const rows = [...(visibleContent(el) as HTMLTableElement).rows].map((tr) => [...tr.cells].map(text));
      if (rows.length) push({ kind: "table", rows });
      return;
    }
    if (tag === "a" && !el.querySelector("img")) {
      const url = safeLink(el.getAttribute("href"), base);
      if (url) { push({ kind: "link", text: text(visibleContent(el)) || url, url }); return; }
    }
    if (tag === "img") {
      if (isSmiley(el)) { buffer += "[表情]"; return; }
      const image = imageBlock(el, base);
      if (image) push(image);
      return;
    }
    const isBlock = BLOCK_TAGS.has(tag);
    if (isBlock) buffer += "\n";
    for (const child of el.childNodes) walk(child);
    if (isBlock) buffer += "\n";
  };

  for (const child of root.childNodes) walk(child);
  flush();
  return blocks;
}

function userId(link: Element | null): string | null {
  return link?.getAttribute("href")?.match(/(?:space-uid-|[?&](?:uid|authorid)=)(\d+)/)?.[1] ?? null;
}

function attachments(node: Element, base: string): PostBlock[] {
  const blocks: PostBlock[] = [];
  for (const item of node.querySelectorAll(".pattl dl.tattl")) {
    const link = item.querySelector("dd a.xw1[href]");
    const url = safeLink(link?.getAttribute("href"), base);
    if (!url) continue;
    const info = item.querySelector("dd em.xg1");
    const downloads = parseCount(text(info).match(/下载次数\s*[:：]\s*([\d,]+)/)?.[1]);
    blocks.push({ kind: "attachment", name: text(link), url, size: sizeOf(info), downloads });
  }
  return blocks;
}

function ratingsOf(node: Element): Pick<Post, "ratings" | "score"> {
  const table = node.querySelector<HTMLTableElement>(".rate table.ratl");
  if (!table) return {};
  const ratings: NonNullable<Post["ratings"]> = [];
  let score: number | null = null;
  // 同一次评分可包含多种积分，按表头列号取值，理由列和空白分值都不计分。
  for (const header of table.rows[0]?.cells ?? []) {
    const total = header.querySelector("i .xi1");
    if (!total) continue;
    const metric = text(header).replace(text(total), "").trim();
    const primary = metric === "邪恶指数";
    const value = Number(text(total).replace(/[,\s]/g, ""));
    if (primary && Number.isFinite(value)) score = value;
    for (const row of table.querySelectorAll<HTMLTableRowElement>(".ratl_l tr")) {
      const raw = text(row.cells[header.cellIndex]).replace(/[,\s]/g, "");
      if (!/^[+-]?\d+$/.test(raw)) continue;
      ratings.push({ author: text(row.cells[0]), score: Number(raw), ...(primary ? {} : { metric }) });
    }
  }
  return { score, ratings };
}

function commentsOf(node: Element): Post["comments"] {
  return [...node.querySelectorAll(".cm .pstl")].map((item) => {
    const author = text(item.querySelector(".psta"));
    const body = item.querySelector(".psti")?.cloneNode(true) as Element | undefined;
    body?.querySelectorAll(".cm-act, script, style").forEach((el) => el.remove());
    const stamp = body?.querySelector("span.xg1");
    const time = timeText(stamp);
    stamp?.remove();
    return { author, text: text(body), time };
  });
}

/** 每楼的“回复”按钮：楼主那一楼是 reppost（只通知），其余楼层是 repquote（引用） */
function replyModeOf(node: Element): FloorReplyMode | undefined {
  const href = node.querySelector("a.fastre")?.getAttribute("href") ?? "";
  if (/[?&]repquote=\d/.test(href)) return "repquote";
  if (/[?&]reppost=\d/.test(href)) return "reppost";
  return undefined;
}

function parsePost(node: Element, base: string): Post | null {
  const pid = node.id.replace(/^post_/, "");
  if (!/^\d+$/.test(pid)) return null;
  const floor = parseCount(text(node.querySelector(".plc .pi strong a em"))) ?? 0;
  // 正文内的局部 .locked 只是隐藏块，不能让前后可见内容一起消失。
  const locked = Boolean(node.querySelector(".plc .locked:not(td.t_f .locked)"));
  const author = node.querySelector(".pls .authi a.xw1");
  const content = node.querySelector("td.t_f");
  return {
    pid,
    floor,
    uid: userId(author) ?? userId(node.querySelector('.plc .pi a[href*="authorid="]')),
    group: text(node.querySelector('.pls p em a[href*="usergroup"]')) || null,
    author: text(author) || text(node.querySelector(".pls .authi")) || "匿名",
    avatar: absUrl(node.querySelector(".pls .avatar img")?.getAttribute("src"), base),
    postedAt: timeText(node.querySelector("em[id^=authorposton]")),
    locked,
    // 被屏蔽楼层只保留元信息，内容由渲染层显示“（内容已屏蔽）”
    blocks: locked ? [] : [...(content ? extractBlocks(content, base) : []), ...attachments(node, base)],
    ...ratingsOf(node),
    comments: commentsOf(node),
    replyMode: replyModeOf(node)
  };
}

/** 页面底部的快速回复框：没登录、帖子关闭或没有回帖权限时不存在，也就不能回帖 */
function quickReplyForm(doc: Document, base: string): { form: ReplyForm | null; tid: string | null } {
  const form = doc.querySelector<HTMLFormElement>("#fastpostform");
  if (!form) return { form: null, tid: null };
  const params = new URL(form.getAttribute("action") ?? "", base).searchParams;
  const fid = params.get("fid") ?? "";
  const tid = params.get("tid");
  const formhash = form.querySelector<HTMLInputElement>("input[name=formhash]")?.value ?? "";
  return {
    form: /^\d+$/.test(fid) && /^\w+$/.test(formhash) ? { fid, formhash } : null,
    tid: tid && /^\d+$/.test(tid) ? tid : null
  };
}

function headerCount(doc: Document, label: string): number | null {
  const match = text(doc.querySelector(".hm.ptn")).match(new RegExp(`${label}[:：]\\s*([\\d,]+)`));
  return match ? Number(match[1].replace(/,/g, "")) : null;
}

/** 进入帖子前所在的列表页码：伪静态 thread-tid-页-列表页.html，或 viewthread 的 extra=page%3DN */
function listPageOf(url: string): number {
  const pretty = url.match(/\/thread-\d+-\d+-(\d+)\.html/);
  if (pretty) return Number(pretty[1]) || 1;
  const extra = new URL(url).searchParams.get("extra") ?? "";
  return Number(extra.match(/page=(\d+)/)?.[1] ?? 1) || 1;
}

function threadParent(forumLink: Element | undefined, base: string): NavLink {
  const fid = idFromHref(forumLink?.getAttribute("href"), "forum");
  const url = fid ? absUrl(`forum-${fid}-${listPageOf(base)}.html`, base) : null;
  return url ? { name: text(forumLink) || "帖子列表", url } : forumIndexLink(base);
}

export function parseThreadDetail(doc: Document, base: string): ThreadDetailPage {
  // 面包屑里最后一个版块链接即所属版块
  const forumLinks = [...doc.querySelectorAll("#pt a")].filter((a) => idFromHref(a.getAttribute("href"), "forum"));
  const firstPost = doc.querySelector("#postlist > div[id^=post_]");
  const quick = quickReplyForm(doc, base);
  const permalink = firstPost?.querySelector(".plc .pi strong a")?.getAttribute("href");
  const tid = idFromHref(permalink, "thread") ?? permalink?.match(/[?&]ptid=(\d+)/)?.[1]
    ?? idFromHref(base, "thread") ?? quick.tid ?? "";
  const posts: Post[] = [];
  for (const node of doc.querySelectorAll("#postlist > div[id^=post_]")) {
    const post = parsePost(node, base);
    if (post) posts.push(post);
  }
  return {
    kind: "thread-detail",
    tid,
    title: text(doc.querySelector("#thread_subject")),
    category: text(doc.querySelector('h1.ts a[href*="typeid="]')).replace(/^\[|\]$/g, "") || null,
    opUid: userId(doc.querySelector("#tath a[href]")) ?? posts.find((post) => post.floor === 1)?.uid ?? null,
    forumName: text(forumLinks[forumLinks.length - 1]) || null,
    views: headerCount(doc, "查看"),
    replies: headerCount(doc, "回复"),
    posts,
    pageInfo: parsePageInfo(doc, base),
    parent: threadParent(forumLinks[forumLinks.length - 1], base),
    reply: quick.form
  };
}
