import type { GuidePage, NotificationsPage, FavPage } from "../model";
import { forumIndexLink, idFromHref, parsePageInfo, safeLink, text, timeText } from "./common";
import { parseThreadRow } from "./thread-list";

export function parseGuide(doc: Document, base: string): GuidePage {
  const view = new URL(base).searchParams.get("view");
  const threads: GuidePage["threads"] = [];
  for (const body of doc.querySelectorAll("tbody[id^=normalthread_], tbody[id^=stickthread_]")) {
    const row = parseThreadRow(body, base);
    if (row) threads.push({ ...row, forumName: text(body.querySelector("td.by > a")) });
  }
  return {
    kind: "guide", view: view === "hot" || view === "digest" ? view : "new",
    threads, pageInfo: parsePageInfo(doc, base), parent: forumIndexLink(base)
  };
}

// Discuz 的 post 同时包含回复和版务提醒，判断类型时排除主题名和引用里的关键词。
function noticeType(row: Element, body: Element): string {
  const code = row.querySelector("dt a[href*='type=']")?.getAttribute("href")?.match(/[?&]type=(\w+)/)?.[1];
  if (code === "pcomment") return "点评";
  if (code === "rate") return "评分";
  if (code === "at") return "提到";
  const event = [...body.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join("");
  return event.match(/点评|评分|提到|回复|引用|评论/)?.[0] ?? "系统";
}

export function parseNotifications(doc: Document, base: string): NotificationsPage {
  const notices: NotificationsPage["notices"] = [];
  const unreadOnly = new URL(base).searchParams.get("isread") === "0";
  for (const row of doc.querySelectorAll("dl[id^=notice_]")) {
    const body = row.querySelector(".ntc_body");
    if (!body) continue;
    let url: string | null = null;
    let from = "";
    // 评分消息中用户名可能出现在帖子链接之后。忽略页头的屏蔽链接和引用里的链接。
    for (const link of body.querySelectorAll("a[href]")) {
      if (link.closest(".quote")) continue;
      const href = safeLink(link.getAttribute("href"), base);
      if (!href) continue;
      const { pathname, searchParams } = new URL(href);
      if (/\/space-uid-\d+\.html$/.test(pathname) || (pathname === "/home.php" && searchParams.has("uid"))) from ||= text(link);
      if (idFromHref(href, "thread") || (pathname === "/forum.php" && searchParams.get("goto") === "findpost")) url ??= href;
    }
    const message = body.cloneNode(true) as Element;
    message.querySelectorAll("a.lit, script, style").forEach((node) => node.remove());
    message.querySelectorAll("br").forEach((node) => node.replaceWith(" "));
    const type = noticeType(row, body);
    notices.push({
      id: row.id.slice("notice_".length), time: timeText(row.querySelector("dt .xg1")),
      type, content: text(message), from: from || (type === "系统" ? "系统" : ""), url,
      unread: unreadOnly || row.matches(".unread, .new, [data-new='1']")
    });
  }
  return { kind: "notice", notices, pageInfo: parsePageInfo(doc, base), parent: forumIndexLink(base) };
}

export function parseFav(doc: Document, base: string): FavPage {
  const favorites: FavPage["favorites"] = [];
  for (const item of doc.querySelectorAll("#favorite_ul li")) {
    for (const link of item.querySelectorAll("a[href]")) {
      const url = safeLink(link.getAttribute("href"), base);
      const tid = idFromHref(url, "thread");
      if (!url || !tid) continue;
      favorites.push({ tid, title: text(link), url, time: timeText(item.querySelector(".xg1")) });
      break;
    }
  }
  return { kind: "fav", favorites, pageInfo: parsePageInfo(doc, base), parent: forumIndexLink(base) };
}
