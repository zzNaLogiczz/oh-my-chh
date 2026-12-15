import type { GenericPage } from "../model";
import { breadcrumbLinks, forumIndexLink, idFromHref, safeLink, text } from "./common";

export const MAX_GENERIC_ROWS = 300;
const SPACE_LABELS = /^(邮箱状态|自定义头衔|个人签名|管理组|用户组|在线时间|注册时间|最后访问|上次活动时间|上次发表时间|所在时区|已用空间|积分|邪恶指数|门户文章|统计信息)\s*[：:]?\s*(.*)$/;
const EXCLUDE = [
  "script", "style", "noscript", "template", "iframe", "header", "footer", "nav", "[role=navigation]",
  "#hd", "#um", "#ft", "#nv", "#pt", "#toptb", "#nav", "#header", "#footer",
  ".appl", ".tbn", ".nav", ".navbar", ".footer", ".p_pop",
  "input", "select", "button", "textarea", "[hidden]", "[aria-hidden=true]"
].join(",");

function redact(value: string): string {
  return value.replace(/([?&](?:formhash|auth|token)=)[^&#\s]+/gi, "$1…");
}

// 编辑器可能恢复了个人草稿。只读面包屑、分类选项和控件是否存在，不读表单值或附件列表。
function protectedPage(page: GenericPage, doc: Document, root: Element, url: URL): GenericPage {
  page.kind = "post";
  const names: Record<string, string> = { newthread: "发表新主题", reply: "回复主题", edit: "编辑帖子" };
  const action = url.searchParams.get("action") ?? "";
  if (url.searchParams.get("mod") === "post" && Object.hasOwn(names, action)) page.title = names[action];
  const board = breadcrumbLinks(doc, url.href).reverse().find((link) =>
    idFromHref(link.url, "forum") && new URL(link.url).origin === url.origin && safeLink(link.url, url.href)
  );
  const fid = url.searchParams.get("fid");
  if (board) page.parent = board;
  else if (fid && /^\d+$/.test(fid)) page.parent = { name: "版块 " + fid, url: new URL("/forum-" + fid + "-1.html", url).href };
  else page.parent = null;

  const options = [...root.querySelectorAll<HTMLOptionElement>("select[name=typeid] option, #typeid option")]
    .filter((option) => option.value && option.value !== "0" && !option.disabled).map(text).filter(Boolean);
  if (options.length) page.fields.push({ label: "主题分类", value: options.join("、") });
  if (root.querySelector("input[name=subject]")) page.fields.push({ label: "标题", value: "在浏览器中查看" });
  if (root.querySelector("textarea, [contenteditable]:not([contenteditable=false])")) page.fields.push({ label: "内容", value: "在浏览器中查看" });
  if (root.querySelector("input[type=file], #e_attach, #attachnotice_attach")) page.fields.push({ label: "附件", value: "在浏览器中上传" });
  if (!page.fields.length) page.fields.push({ label: "操作", value: "请在浏览器中打开" });
  return page;
}

export function parseGeneric(doc: Document, base: string, kind: GenericPage["kind"], sourceTitle = doc.title): GenericPage {
  const url = new URL(base);
  const area = doc.querySelector("#ct") ?? doc.querySelector("#wp") ??
    [...doc.querySelectorAll(".wp")].find((el) => !el.closest(EXCLUDE)) ?? doc.body;
  const title = sourceTitle.replace(/\s*-\s*Chiphell\b.*/i, "").trim() || "页面";
  const page: GenericPage = {
    kind, title: redact(title), source: redact(base), parent: forumIndexLink(base),
    heads: [], fields: [], links: [], omitted: 0
  };
  if (kind === "post" || url.searchParams.get("mod") === "spacecp" ||
      area.querySelector("#editorbox, #postform, textarea, [contenteditable]:not([contenteditable=false]), input[type=file], input[type=password]")) {
    return protectedPage(page, doc, area, url);
  }

  // 首次加载可能直接解析原网页；清理和拆行只在无浏览上下文的副本上进行。
  const root = doc.implementation.createHTMLDocument().importNode(area, true);
  for (const node of root.querySelectorAll(EXCLUDE)) node.remove();
  page.title = redact(text(root.querySelector("h1"))) || page.title;
  const field = (label: string, value: string) => {
    if (!label && !value) return;
    if (page.fields.length + page.heads.length < MAX_GENERIC_ROWS) {
      page.fields.push({ label: redact(label.replace(/[：:]$/, "").trim()), value: redact(value.trim()) });
    } else page.omitted++;
  };
  const paragraph = (line: string) => {
    const pair = (kind === "space" ? line.match(SPACE_LABELS) : null) ?? line.match(/^([^：:]{1,48})[：:](?!\/\/)(.+)$/);
    if (pair) field(pair[1], pair[2]);
    else field("", line);
  };

  // 保留 div 内的散文和嵌套行内文字，按块换行；已作为标签值读取的子树不再二次遍历。
  function readBlock(block: Element): void {
    let line = "", hasText = false;
    const flush = () => {
      // 纯链接已进入链接表，重复输出会在链接密集页把真正可点击的行挤出上限。
      if (hasText) paragraph(line.replace(/\s+/g, " ").trim());
      line = "";
      hasText = false;
    };
    for (const node of block.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        line += node.textContent;
        hasText ||= !!node.textContent?.trim();
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const el = node as Element;
      if (!el.matches("h1,h2,h3,h4,h5,h6,div,section,article,main,aside,details,summary,form,fieldset,p,li,ul,ol,dl,dt,dd,table,thead,tbody,tfoot,tr,blockquote,pre,br,hr")) {
        line += el.textContent;
        hasText ||= !el.matches("a[href]") && !!el.textContent?.trim();
        continue;
      }
      flush();
      if (/^H[1-6]$/.test(el.tagName)) {
        const heading = redact(text(el));
        if (heading && heading !== page.title) {
          if (page.fields.length + page.heads.length < MAX_GENERIC_ROWS) page.heads.push(heading);
          else page.omitted++;
        }
      } else if (el.matches("dt") && el.nextElementSibling?.matches("dd")) {
        continue;
      } else if (el.matches("dd") && el.previousElementSibling?.matches("dt")) {
        field(text(el.previousElementSibling), text(el));
      } else if (el.matches("tr")) {
        const cells = [...el.children];
        for (let i = 0; i < cells.length; i++) {
          if (cells[i].matches("th") && cells[i + 1]?.matches("td")) {
            field(text(cells[i]), text(cells[i + 1]));
            i++;
          } else readBlock(cells[i]);
        }
      } else if (kind === "space" && el.matches("li") && el.firstElementChild?.matches("em")) {
        const label = text(el.firstElementChild);
        field(label, text(el).slice(label.length));
      } else readBlock(el);
    }
    flush();
  }
  readBlock(root);
  const seen = new Set<string>();
  for (const link of root.querySelectorAll("a[href]")) {
    const target = safeLink(link.getAttribute("href"), base);
    if (!target || target === base || seen.has(target)) continue;
    seen.add(target);
    const name = text(link) || link.getAttribute("title") || link.querySelector("img")?.getAttribute("alt") || target;
    if (page.links.length + page.fields.length + page.heads.length < MAX_GENERIC_ROWS) page.links.push({ name: redact(name), url: target });
    else page.omitted++;
  }
  return page;
}
