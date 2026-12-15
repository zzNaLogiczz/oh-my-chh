// 提示页可能由重定向产生，同时保留请求地址和最终地址。
import type { ExcelPage } from "../model";
import { parseGuide, parseNotifications, parseFav } from "./collections";
import { parseForumIndex } from "./forum-index";
import { parseGeneric } from "./generic";
import { detectNotice, pageSession } from "./notice";
import { parseArticle, parsePortalList } from "./portal";
import { detectExcelRoute } from "./route";
import { parseSearch } from "./search";
import { parseThreadDetail } from "./thread-detail";
import { parseThreadList } from "./thread-list";

function parseContent(doc: Document, url: string, sourceTitle: string): ExcelPage {
  const route = detectExcelRoute(new URL(url));
  switch (route) {
    case "forum-index": return parseForumIndex(doc, url);
    case "thread-list": return parseThreadList(doc, url);
    case "thread-detail": return parseThreadDetail(doc, url);
    case "search": return parseSearch(doc, url);
    case "portal-list": return parsePortalList(doc, url);
    case "article": return parseArticle(doc, url);
    case "guide": return parseGuide(doc, url);
    case "notice": return parseNotifications(doc, url);
    case "fav": return parseFav(doc, url);
    case "portal-home": return parseGeneric(doc, url, "generic", sourceTitle);
    default: return parseGeneric(doc, url, route, sourceTitle);
  }
}

export function parsePage(doc: Document, url: string, requestedUrl = url, sourceTitle = doc.title): ExcelPage {
  const page = detectNotice(doc, new URL(url), new URL(requestedUrl)) ?? parseContent(doc, url, sourceTitle);
  const session = pageSession(doc);
  if (session.guest && page.kind === "thread-detail") page.reply = null;
  return { ...page, ...session };
}

export { detectExcelRoute } from "./route";
