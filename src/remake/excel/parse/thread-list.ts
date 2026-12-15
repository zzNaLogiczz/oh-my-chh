// 帖子列表解析：#threadlisttableid 下的 stickthread_* / normalthread_* tbody
import type { ThreadListPage, ThreadRow } from "../model";
import { safeLink, exactCount, forumIndexLink, idFromHref, parsePageInfo, text, timeText } from "./common";

export function parseThreadRow(body: Element, base: string): ThreadRow | null {
  const link = body.querySelector("a.xst");
  const url = safeLink(link?.getAttribute("href"), base);
  const tid = body.id.replace(/^(?:stick|normal)thread_/, "") || idFromHref(link?.getAttribute("href"), "thread");
  if (!link || !url || !tid) return null;

  // 导读会在作者前插入版块列，最后两列仍是作者和最后回复人
  const [authorCell, lastCell] = [...body.querySelectorAll("td.by")].slice(-2);
  const num = body.querySelector("td.num");
  return {
    tid, title: text(link), url,
    category: text(body.querySelector('th em a[href*="typeid="]')) || null,
    author: text(authorCell?.querySelector("cite a")) || null,
    createdAt: timeText(authorCell?.querySelector("em")),
    replies: exactCount(num?.querySelector("a")),
    views: exactCount(num?.querySelector("em")),
    lastPostAt: timeText(lastCell?.querySelector("em")),
    lastPostBy: text(lastCell?.querySelector("cite a")) || null,
    pinned: body.id.startsWith("stickthread_")
  };
}

export function parseThreadList(doc: Document, base: string): ThreadListPage {
  const forumLink = doc.querySelector("#ct h1 a");
  const categories = [...doc.querySelectorAll("#thread_types li > a[href]")].flatMap((link) => {
    const url = safeLink(link.getAttribute("href"), base);
    if (!url) return [];
    const id = new URL(url).searchParams.get("typeid");
    // 类名本身可能带数字，单独移除数量节点，不能用正则裁掉末尾的数字。
    const label = link.cloneNode(true) as Element;
    label.querySelector(".num")?.remove();
    return [{ id, name: text(label), count: exactCount(link.querySelector(".num")) }];
  });
  const threads: ThreadRow[] = [];
  for (const body of doc.querySelectorAll("tbody[id^=stickthread_], tbody[id^=normalthread_]")) {
    const row = parseThreadRow(body, base);
    if (row) threads.push(row);
  }
  // 置顶帖在 DOM 中本就靠前；稳定排序保证即便模板变化也先置顶
  threads.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  return {
    kind: "thread-list",
    fid: idFromHref(forumLink?.getAttribute("href"), "forum") ?? idFromHref(base, "forum") ?? "",
    forumName: text(forumLink),
    threads, categories,
    pageInfo: parsePageInfo(doc, base),
    parent: forumIndexLink(base)
  };
}
